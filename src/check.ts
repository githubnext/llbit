import { calls, describe, int32, type Range, type Value } from "./makecode.ts"
import type { Instruction } from "./thumb.ts"

export class Diagnostic extends Error {
    constructor(line: number, message: string) {
        super(line ? `line ${line}: ${message}` : message)
    }
}

// Undefined means not definitely initialized, including a text/integer conflict.
type Cell = Value | undefined

function join(old: Cell, next: Cell, widen: boolean): Cell {
    if (old === next) return old
    if (!old || !next || old === "text" || next === "text") return undefined
    if (old[0] <= next[0] && old[1] >= next[1]) return old
    return [
        next[0] < old[0] ? (widen ? int32[0] : next[0]) : old[0],
        next[1] > old[1] ? (widen ? int32[1] : next[1]) : old[1],
    ]
}

function narrow([lo, hi]: Range, cc: number, n: number): Range | undefined {
    switch (cc) {
        case 0: lo = Math.max(lo, n); hi = Math.min(hi, n); break // eq
        case 1: if (lo === n) lo++; if (hi === n) hi--; break // ne
        case 10: lo = Math.max(lo, n); break // ge
        case 11: hi = Math.min(hi, n - 1); break // lt
        case 12: lo = Math.max(lo, n + 1); break // gt
        case 13: hi = Math.min(hi, n); break // le
    }
    return lo <= hi ? [lo, hi] : undefined
}

export function check(code: Instruction[]) {
    const targets = new Set<number>()
    const edges = code.map((ins, i) => {
        if (ins.op !== "branch") return [i + 1]
        targets.add(ins.target)
        return ins.cc === 14 ? [ins.target] : [ins.target, i + 1]
    })

    // Removing guaranteed yields must leave a DAG, even for loops with a bypass.
    const mark = new Uint8Array(code.length)
    function visit(i: number) {
        if (i === code.length || mark[i] === 2) return
        const ins = code[i]
        if (mark[i]) throw new Diagnostic(ins.line, "every cycle must call basic.pause or basic.showIcon")
        mark[i] = 1
        if (ins.op !== "bl" || !calls[ins.slot].yields) edges[i].forEach(visit)
        mark[i] = 2
    }
    code.forEach((_, i) => visit(i))

    const states: Cell[][] = [Array(7).fill(undefined)]
    const pending = new Set([0])
    const updates = new Uint16Array(code.length)
    function propagate(i: number, regs: Cell[]) {
        if (i === code.length) return
        const old = states[i]
        if (old) {
            // Widen growing intervals after one byte's worth of iterations so
            // unbounded counters converge without assuming they don't wrap.
            const merged = old.map((v, r) => join(v, regs[r], updates[i] >= 256))
            if (merged.every((v, r) => v === old[r])) return
            states[i] = merged
        } else states[i] = regs
        updates[i]++
        pending.add(i)
    }

    while (pending.size) {
        const i = pending.values().next().value!
        pending.delete(i)
        const ins = code[i]
        const regs = states[i].slice()
        function read(r: number): Value {
            const v = regs[r]
            if (!v) throw new Diagnostic(ins.line, `initialize r${r} on every path; calls clobber r0-r3`)
            return v
        }
        function scalar(r: number): Range {
            const v = read(r)
            if (v === "text") throw new Diagnostic(ins.line, "text can only be passed to basic.showString")
            return v
        }

        switch (ins.op) {
            case "movs": case "movw": regs[ins.reg] = [ins.imm, ins.imm]; break
            case "mov": regs[ins.reg] = scalar(ins.src); break
            case "adr": regs[0] = "text"; break
            case "adds": case "subs": {
                const [lo, hi] = scalar(ins.reg)
                const d = ins.op === "adds" ? ins.imm : -ins.imm
                regs[ins.reg] = lo + d < int32[0] || hi + d > int32[1] ? int32 : [lo + d, hi + d]
                break
            }
            case "cmp": case "cmpReg":
                scalar(ins.reg)
                if (ins.op === "cmpReg") scalar(ins.src)
                break
            case "branch": {
                if (ins.cc === 14) break
                const cmp = code[i - 1]
                if (!cmp || (cmp.op !== "cmp" && cmp.op !== "cmpReg") || targets.has(i))
                    throw new Diagnostic(ins.line, "conditional branch must follow cmp with no jump into the branch")
                const rhs = "imm" in cmp ? [cmp.imm, cmp.imm] : scalar(cmp.src)
                if (rhs[0] !== rhs[1]) break
                for (const [side, dest] of edges[i].entries()) {
                    // ARM pairs each condition with its inverse at cc ^ 1.
                    const value = narrow(scalar(cmp.reg), ins.cc ^ side, rhs[0])
                    if (!value) continue
                    const path = regs.slice()
                    path[cmp.reg] = value
                    propagate(dest, path)
                }
                continue
            }
            case "bl": {
                const call = calls[ins.slot]
                call.args.forEach((expected, r) => {
                    const v = read(r)
                    if (expected === "text" ? v !== "text" :
                        v === "text" || v[0] < expected[0] || v[1] > expected[1])
                        throw new Diagnostic(ins.line, `${call.name} needs r${r} = ${describe(expected)}, got ${describe(v)}`)
                })
                regs.fill(undefined, 0, 4)
                regs[0] = call.result
                break
            }
        }
        for (const dest of edges[i]) propagate(dest, regs)
    }
    code.forEach((ins, i) => {
        if (!states[i]) throw new Diagnostic(ins.line, "unreachable instruction")
    })
}
