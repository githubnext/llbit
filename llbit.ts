import { readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { parseArgs } from "node:util"
import { generate, prompt, type Model } from "./src/agent.ts"
import { intelHex, loadRuntime } from "./src/codal.ts"
import { assemble } from "./src/thumb.ts"

const usage = `node llbit.ts ask "Describe your program" [-o program.hex]
node llbit.ts prompt [description]
node llbit.ts check file.s
node llbit.ts build file.s [-o program.hex]

ask uses LLBIT_MODEL, LLBIT_ENDPOINT (default: http://127.0.0.1:11434/v1/chat/completions)
and optionally LLBIT_API_KEY. For check/build, use - to read assembly from stdin.`

const chat: Model = async messages => {
    const { LLBIT_MODEL, LLBIT_ENDPOINT, LLBIT_API_KEY } = process.env
    if (!LLBIT_MODEL) throw new Error("Set LLBIT_MODEL to use ask, or use prompt with your existing agent")
    const response = await fetch(LLBIT_ENDPOINT || "http://127.0.0.1:11434/v1/chat/completions", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            ...(LLBIT_API_KEY ? { Authorization: `Bearer ${LLBIT_API_KEY}` } : {}),
        },
        body: JSON.stringify({ model: LLBIT_MODEL, messages, stream: false }),
        signal: AbortSignal.timeout(90_000),
        redirect: "error",
    })
    if (!response.ok) throw new Error(`Model endpoint returned HTTP ${response.status} ${response.statusText}`)
    const answer = (await response.json())?.choices?.[0]?.message?.content
    if (typeof answer !== "string") throw new Error("Expected a Chat Completions response with text content")
    return answer
}

async function main() {
    const { positionals, values } = parseArgs({
        allowPositionals: true,
        options: { output: { type: "string", short: "o" }, help: { type: "boolean", short: "h" } },
    })
    const [command, input] = positionals
    if (values.help || !command) return console.log(usage)
    if (command === "prompt") return console.log(prompt, "\n\n" + positionals.slice(1).join(" "))
    if (!["ask", "build", "check"].includes(command) || positionals.length !== 2) throw new Error(usage)
    const output = values.output ?? "program.hex"
    if (!output.endsWith(".hex")) throw new Error("Output filename must end in .hex")
    if (command === "build" && resolve(input) === resolve(output)) throw new Error("Output would overwrite source")

    const runtime = loadRuntime()
    const result = command === "ask" ? await generate(input, chat, runtime) : {
        bytes: assemble(readFileSync(input === "-" ? 0 : input, "utf8"), runtime),
    }
    const size = `${result.bytes.length}/${runtime.capacity} application bytes`
    if (command === "check") return console.log(`OK: ${size}`)
    const hex = intelHex(runtime, result.bytes)
    if ("source" in result) {
        const file = output.slice(0, -4) + ".s"
        writeFileSync(file, result.source)
        console.log(`${file} (attempt ${result.attempt})`)
    }
    writeFileSync(output, hex)
    console.log(`${output}: ${size}`)
}

main().catch(error => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
})
