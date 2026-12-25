import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { calls } from "./makecode.ts"

const digest = "48126663fde91b4b4a7b76accab60d6b8233a8bb206c3349f870d7efe76a2d4a"
type Segment = { address: number, data: Buffer }

// Only the pinned ELF32 little-endian CODAL image is trusted, not arbitrary ELF files.
export function loadRuntime(elf = readFileSync(new URL("../firmware/codal-v2.elf", import.meta.url))) {
    if (createHash("sha256").update(elf).digest("hex") !== digest)
        throw new Error("Wrong or damaged CODAL image: expected the bundled micro:bit V2 ELF")

    const segments: Segment[] = []
    const ph = elf.readUInt32LE(28)
    for (let i = 0; i < elf.readUInt16LE(44); i++) {
        const pos = ph + i * elf.readUInt16LE(42)
        const length = elf.readUInt32LE(pos + 16)
        if (elf.readUInt32LE(pos) !== 1 || !length) continue // file-backed PT_LOAD
        const offset = elf.readUInt32LE(pos + 4)
        // Use the load address, not the RAM destination of initialized data.
        segments.push({ address: elf.readUInt32LE(pos + 12), data: elf.subarray(offset, offset + length) })
    }

    const flash = segments.find(s => s.address === 0)?.data
    const header = flash?.indexOf("LLBITV1\0")
    if (!flash || header === undefined || header < 0) throw new Error("Missing CODAL exports")
    const entry = flash.readUInt32LE(header + 8)
    const capacity = flash.readUInt32LE(header + 12)
    const table = header + 16
    if (capacity !== 256 || entry % 4 || table > 0xffff || calls.length > 32 ||
        segments.some(s => s.address < entry + capacity && s.address + s.data.length > entry))
        throw new Error("Incompatible CODAL application slot or export table")
    for (let i = 0; i < calls.length; i++) {
        const pointer = flash.readUInt32LE(table + i * 4)
        if (!(pointer & 1) || pointer >= flash.length) throw new Error(`Invalid Thumb export: ${calls[i].name}`)
    }
    return { segments, entry, capacity, table }
}

export type Runtime = ReturnType<typeof loadRuntime>

function record(type: number, address: number, data: Uint8Array): string {
    const bytes = Buffer.from([data.length, address >> 8, address, type, ...data, 0])
    bytes[bytes.length - 1] = -bytes.reduce((sum, b) => sum + b, 0)
    return ":" + bytes.toString("hex").toUpperCase()
}

export function intelHex(runtime: Runtime, program: Buffer): string {
    if (program.length > runtime.capacity) throw new Error("Application exceeds its flash slot")
    const segments = [...runtime.segments, { address: runtime.entry, data: program }]
    const lines: string[] = []
    let page = -1
    for (const segment of segments.sort((a, b) => a.address - b.address)) {
        for (let i = 0; i < segment.data.length;) {
            const address = segment.address + i
            if (page !== address >>> 16) {
                page = address >>> 16
                lines.push(record(4, 0, Uint8Array.of(page >> 8, page)))
            }
            const low = address & 0xffff
            const chunk = segment.data.subarray(i, i + Math.min(16, 0x10000 - low))
            lines.push(record(0, low, chunk))
            i += chunk.length
        }
    }
    return lines.join("\r\n") + "\r\n:00000001FF\r\n"
}
