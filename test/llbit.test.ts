import { strict as assert } from "node:assert"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { generate } from "../src/agent.ts"
import { intelHex, loadRuntime } from "../src/codal.ts"
import { assemble } from "../src/thumb.ts"

const runtime = loadRuntime()
const compile = (source: string) => assemble(source, runtime)
const example = (name: string) => readFileSync(new URL(`../examples/${name}.s`, import.meta.url), "utf8")

test("blink uses a protected table, late-bound Thumb calls and a short backward branch", () => {
    const code = compile(`loop:
        movs r0, #2
        movs r1, #2
        bl led.toggle
        movw r0, #500
        bl basic.pause
        b loop`)
    assert.equal(code.toString("hex"), "f8b54ef6784702200221fb69984740f2f4103b689847f6e7f8bd")
})

test("only bounded, deduplicated flash text can reach showString", () => {
    const text = 'adr r0, "A;B@C"\nmovs r1, #100\nbl basic.showString\n'
    const code = compile(text + text)
    assert.equal(code.indexOf("A;B@C\0"), code.lastIndexOf("A;B@C\0"))
    for (const pc of [6, 14]) {
        const address = ((pc + 4) & ~3) + (code[pc] * 4)
        assert.equal(code.subarray(address).toString(), "A;B@C\0")
    }
    assert.throws(() => compile('movs r0, #0\nmovs r1, #20\nbl basic.showString'), /text literal/)
    assert.throws(() => compile('adr r0, "Hi"\nadds r0, #1'), /text can only/)
    assert.throws(() => compile('adr r0, "Hi"\nbl basic.pause'), /needs r0/)
    assert.throws(() => compile(`adr r0, "${"a".repeat(33)}"`), /1-32/)
})

test("no raw data, memory, private registers, indirect calls or arbitrary addresses", () => {
    for (const source of [
        ".word 0x4770", "ldr r0, [r1]", "str r1, [sp]", "pop {pc}", "bx lr",
        "blx r3", "movw r7, #0", "mov r0, r7", "mov pc, r0", "b 0x100", "bl 0x1234",
        "bl input.onButtonPressed", "bl __proto__", "b missing", "a:\na:\nbl basic.clearScreen",
    ]) assert.throws(() => compile(source), /line \d+:/, source)
})

test("must initialize call arguments on all paths and not reuse clobbered registers or flags", () => {
    assert.throws(() => compile("bl basic.clearScreen\nbl basic.pause"), /initialize r0/)
    assert.throws(() => compile(`bl input.logoIsPressed
        cmp r0, #0
        beq skip
        movs r1, #2
        skip:
        bl led.plot`), /initialize r1/)
    assert.throws(() => compile("movs r0, #5\nbl basic.pause\nbeq exit\nexit:"), /follow cmp/)
    assert.throws(() => compile(`bl input.temperature
        cmp r0, #2
        bgt use
        cmp r0, #4
        use:
        beq done
        bl basic.clearScreen
        done:`), /no jump/)
})

test("proves a bounded coordinate across a loop and catches the first off-by-one", () => {
    const row = `movs r4, #0
        next:
        mov r0, r4
        movs r1, #2
        bl led.plot
        movs r0, #100
        bl basic.pause
        adds r4, #1
        cmp r4, #5
        blt next`
    compile(row)
    assert.throws(() => compile(row.replace("blt", "ble")), /line 5: led.plot needs r0 = 0..4/)
    assert.throws(() => compile("movs r0, #0\nsubs r0, #1\nbl led.setBrightness"), /0..255/)
})

test("rejects a cycle even when another path through the loop yields", () => {
    assert.throws(() => compile(`poll:
        bl input.logoIsPressed
        cmp r0, #0
        beq poll
        movs r0, #20
        bl basic.pause
        b poll`), /every cycle/)
    assert.throws(() => compile("movs r0, #0\nbl basic.pause"), /1..65535/)
    assert.throws(() => compile("b end\nbl basic.clearScreen\nend:"), /unreachable/)
    compile(example("heart"))
    compile(example("count"))
})

test("counts frame, wide instructions, alignment and literals against the 256-byte budget", () => {
    const full = "movw r0, #65535\n".repeat(62)
    assert.equal(compile(full).length, 256)
    assert.throws(() => compile(full + "bl basic.pause"), /260 bytes/)
    assert.throws(() => compile(full + 'adr r0, "a"'), /262 bytes/)
})

test("repair loop returns only a checked candidate, with the request and diagnostics in context", async () => {
    const request = "Pause for one second"
    const result = await generate(request, async messages => {
        assert.equal(messages[1].content, request)
        if (messages.length === 2) return "movs r0, #1000\nbl basic.pause"
        assert.match(messages.at(-1)!.content, /line 1:.*movw/)
        return "```asm\nmovw r0, #1000\nbl basic.pause\n```"
    }, runtime)
    assert.equal(result.attempt, 2)
    assert.equal(result.source, "movw r0, #1000\nbl basic.pause\n")
    assert.deepEqual(result.bytes, compile(result.source))
})

test("bounded retries, no guessing on unsupported requests or provider errors", async () => {
    let attempts = 0
    await assert.rejects(generate("test", async () => { attempts++; return "bx r0" }, runtime), /all 3 attempts/)
    assert.equal(attempts, 3)
    await assert.rejects(generate("test", async () => "UNSUPPORTED: no radio", runtime), /no radio/)
    await assert.rejects(generate("test", async () => { throw new Error("offline") }, runtime), /offline/)
})

test("Intel HEX preserves every CODAL load segment and adds only the application", () => {
    const code = compile(example("heart"))
    const records = intelHex(runtime, code).trim().split("\r\n")
    assert.equal(records.pop(), ":00000001FF")
    const flash = new Map<number, number>()
    let high = 0
    for (const line of records) {
        const row = Buffer.from(line.slice(1), "hex")
        assert.equal(row[0] + 5, row.length)
        assert.equal(row.reduce((sum, b) => sum + b, 0) & 255, 0)
        if (row[3] === 4) high = row.readUInt16BE(4) * 65536
        else {
            assert.equal(row[3], 0)
            const base = high + row.readUInt16BE(1)
            for (let i = 0; i < row[0]; i++) {
                assert.ok(!flash.has(base + i))
                flash.set(base + i, row[4 + i])
            }
        }
    }
    for (const { address, data } of [...runtime.segments, { address: runtime.entry, data: code }]) {
        data.forEach((byte, i) => {
            assert.equal(flash.get(address + i), byte)
            flash.delete(address + i)
        })
    }
    assert.equal(flash.size, 0)
})

test("a different CODAL image cannot silently change the call ABI", () => {
    const elf = readFileSync(new URL("../firmware/codal-v2.elf", import.meta.url))
    elf[0] ^= 1
    assert.throws(() => loadRuntime(elf), /damaged CODAL/)
})
