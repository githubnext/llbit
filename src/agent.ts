import { Diagnostic } from "./check.ts"
import { loadRuntime } from "./codal.ts"
import { calls, constants, describe } from "./makecode.ts"
import { assemble } from "./thumb.ts"

export type Message = { role: "system" | "user" | "assistant", content: string }
export type Model = (messages: readonly Message[]) => Promise<string>

export const prompt = `Write a tiny ARM Thumb program for the BBC micro:bit V2.
Return only assembly, one instruction per line. No directives, raw data, stack,
memory access, indirect jumps, or return instruction. If the request cannot be
implemented, reply UNSUPPORTED: followed by a short reason.

Start at the first instruction; fall off the end to finish. Use only r0-r6.
Labels like again: go on their own line. Comments start with @.
Allowed forms (d,s are registers, n is unsigned, # is required):
  movs d, #n   (0..255)      movw d, #n  (0..65535)
  mov d, s     adds d, #n    subs d, #n  (0..255)
  cmp d, #n    cmp d, s      (immediate 0..255)
  b label      beq/bne/blt/ble/bgt/bge label (signed; immediately after cmp)
  adr r0, "HELLO" (1..32 printable ASCII characters without double quotes)
  bl name      (only the MakeCode names below)

Initialize every register before reading it. Calls take arguments in order
from r0; all destroy r0-r3 except the indicated result in r0. Keep state in
r4-r6. Text is only valid for basic.showString. Use polling for input;
implement forever with a branch. EVERY cycle needs basic.pause or basic.showIcon.
Use at most 256 bytes including 8 bytes overhead, text and alignment. Calls
and movw take 4 bytes; other instructions take 2. Do not emit unreachable code.

MakeCode vocabulary (arguments are mandatory, including intervals):
${calls.map(c => `${c.name}(${c.args.map(describe).join(", ")})${c.result ? " -> " + describe(c.result) : ""} : ${c.block}`).join("\n")}
Named immediates: ${[...constants.keys()].map(c => "#" + c).join(", ")}

Example: blink the center LED every half second forever
again:
  movs r0, #2
  movs r1, #2
  bl led.toggle
  movw r0, #500
  bl basic.pause
  b again`

export async function generate(request: string, model: Model, runtime = loadRuntime()) {
    if (!request.trim()) throw new Error("Describe a micro:bit program")
    const messages: Message[] = [
        { role: "system", content: prompt },
        { role: "user", content: request },
    ]
    for (let attempt = 1; ; attempt++) {
        const answer = (await model([...messages])).trim()
        if (answer.startsWith("UNSUPPORTED:")) throw new Error(answer)
        const fenced = /^```(?:asm|armasm|assembly)?\s*\n([\s\S]*?)\n```$/i.exec(answer)
        const source = (fenced?.[1] ?? answer).trim() + "\n"
        try {
            return { source, bytes: assemble(source, runtime), attempt }
        } catch (error) {
            if (!(error instanceof Diagnostic)) throw error
            if (attempt === 3) throw new Error(`Checker rejected all 3 attempts. Last error: ${error.message}`)
            messages.push(
                { role: "assistant", content: answer.slice(0, 8192) },
                { role: "user", content: `Checker: ${error.message}. Return the complete corrected assembly only.` },
            )
        }
    }
}
