import type { Runtime } from "./codal.ts"
import { check, Diagnostic } from "./check.ts"
import { calls, constants } from "./makecode.ts"

const conditions = new Map([
    ["beq", 0], ["bne", 1], ["bge", 10], ["blt", 11], ["bgt", 12], ["ble", 13], ["b", 14],
])

type Operation =
    | { op: "movs" | "movw" | "adds" | "subs" | "cmp", reg: number, imm: number }
    | { op: "mov" | "cmpReg", reg: number, src: number }
    | { op: "adr", text: string }
    | { op: "bl", slot: number }
    | { op: "branch", cc: number, target: number }

export type Instruction = Operation & { line: number, offset: number }

function parse(text: string, line: number, labels: Map<string, number>): Operation {
    const [op] = text.split(/\s/, 1)
    if (op === "mov" || op === "cmp") {
        const m = /^\w+\s+r([0-6])\s*,\s*r([0-6])$/.exec(text)
        if (m) return { op: op === "mov" ? "mov" : "cmpReg", reg: +m[1], src: +m[2] }
    }
    if (op === "movs" || op === "movw" || op === "adds" || op === "subs" || op === "cmp") {
        const m = /^\w+\s+r([0-6])\s*,\s*#([\w.]+)$/.exec(text)
        const max = op === "movw" ? 65535 : 255
        if (!m) throw new Diagnostic(line, `expected ${op} r0..r6, #0..${max}`)
        const imm = /^(?:\d+|0x[\da-f]+)$/i.test(m[2]) ? Number(m[2]) : constants.get(m[2])
        if (imm === undefined || imm > max)
            throw new Diagnostic(line, `expected a MakeCode constant or 0..${max}${max === 255 ? " (use movw for larger values)" : ""}`)
        return { op, reg: +m[1], imm }
    }
    if (op === "adr") {
        const m = /^adr\s+r0\s*,\s*"([ !#-~]{1,32})"$/.exec(text)
        if (!m) throw new Diagnostic(line, 'expected adr r0, "1-32 printable ASCII characters"')
        return { op, text: m[1] }
    }
    const operand = text.slice(op.length).trim()
    if (op === "bl") {
        const slot = calls.findIndex(call => call.name === operand)
        if (slot < 0) throw new Diagnostic(line, "bl requires an allowed MakeCode function")
        return { op, slot }
    }
    const cc = conditions.get(op)
    if (cc !== undefined) {
        const target = labels.get(operand)
        if (target === undefined) throw new Diagnostic(line, "branch requires a defined local label")
        return { op: "branch", cc, target }
    }
    throw new Diagnostic(line, "unsupported instruction or syntax; use only the listed Thumb forms and r0-r6")
}

function movw(bytes: Buffer, offset: number, reg: number, value: number) {
    // Thumb-2 MOVW distributes imm16 across imm4:i:imm3:imm8.
    bytes.writeUInt16LE(0xf240 | (value >> 12) | ((value >> 1) & 0x400), offset)
    bytes.writeUInt16LE(((value & 0x700) << 4) | (reg << 8) | (value & 0xff), offset + 2)
}

export function assemble(source: string, runtime: Runtime): Buffer {
    if (source.length > 8192) throw new Diagnostic(0, "source exceeds 8192 characters")
    const labels = new Map<string, number>()
    const lines: { text: string, line: number }[] = []
    for (const [index, raw] of source.split(/\r?\n/).entries()) {
        const line = index + 1
        const text = raw.replace(/("[^"]*")|[@;].*$/g, (_, quoted) => quoted ?? "").trim()
        if (!text) continue
        const label = /^([a-zA-Z_]\w*):$/.exec(text)
        if (label) {
            if (labels.has(label[1])) throw new Diagnostic(line, "duplicate label")
            labels.set(label[1], lines.length)
        } else lines.push({ text, line })
    }
    if (!lines.length) throw new Diagnostic(0, "empty program")

    let size = 6 // push {r3-r7, lr}; movw r7, #table
    const code: Instruction[] = lines.map(({ text, line }) => {
        const instruction = { ...parse(text, line, labels), line, offset: size }
        size += instruction.op === "movw" || instruction.op === "bl" ? 4 : 2
        return instruction
    })
    const exit = size
    size += 2 // pop {r3-r7, pc}
    const strings = new Map<string, number>()
    for (const ins of code) {
        if (ins.op !== "adr" || strings.has(ins.text)) continue
        size = (size + 3) & ~3
        strings.set(ins.text, size)
        size += ins.text.length + 1
    }
    if (size > runtime.capacity)
        throw new Diagnostic(0, `program is ${size} bytes; limit is ${runtime.capacity} including the frame and text`)
    check(code)

    const bytes = Buffer.alloc(size)
    bytes.writeUInt16LE(0xb5f8, 0)
    movw(bytes, 2, 7, runtime.table)
    bytes.writeUInt16LE(0xbdf8, exit)
    for (const [text, offset] of strings) bytes.write(text, offset, "ascii")
    for (const ins of code) {
        const at = ins.offset
        switch (ins.op) {
            case "movw": movw(bytes, at, ins.reg, ins.imm); break
            case "movs": case "adds": case "subs": case "cmp": {
                const op = { movs: 0x2000, adds: 0x3000, subs: 0x3800, cmp: 0x2800 }[ins.op]
                bytes.writeUInt16LE(op | (ins.reg << 8) | ins.imm, at)
                break
            }
            case "mov": case "cmpReg":
                bytes.writeUInt16LE((ins.op === "mov" ? 0x4600 : 0x4280) | (ins.src << 3) | ins.reg, at)
                break
            case "adr": {
                const base = (at + 4) & ~3
                bytes.writeUInt16LE(0xa000 | ((strings.get(ins.text)! - base) >> 2), at)
                break
            }
            case "branch": {
                // The entire slot is 256 bytes, within even B<cond>'s signed reach.
                const delta = ((code[ins.target]?.offset ?? exit) - at - 4) >> 1
                bytes.writeUInt16LE(ins.cc === 14 ? 0xe000 | (delta & 0x7ff)
                    : 0xd000 | (ins.cc << 8) | (delta & 0xff), at)
                break
            }
            case "bl":
                // Late binding on the device. No label can target the BLX half.
                bytes.writeUInt16LE(0x683b | (ins.slot << 6), at) // ldr r3, [r7, #slot*4]
                bytes.writeUInt16LE(0x4798, at + 2) // blx r3
                break
        }
    }
    return bytes
}
