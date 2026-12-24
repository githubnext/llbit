export type Range = readonly [number, number]
export type Value = Range | "text"

export const int32: Range = [-2147483648, 2147483647]
const pixel: Range = [0, 4]
const byte: Range = [0, 255]
const bool: Range = [0, 1]
const duration: Range = [1, 65535]
const interval: Range = [1, 10000]

export const constants = new Map<string, number>([
    ["Button.A", 1], ["Button.B", 2], ["Button.AB", 3],
    ["Dimension.X", 0], ["Dimension.Y", 1], ["Dimension.Z", 2],
    ["IconNames.Heart", 0], ["IconNames.SmallHeart", 1],
    ["IconNames.Yes", 2], ["IconNames.No", 3],
    ["IconNames.Happy", 4], ["IconNames.Sad", 5],
])

export interface Call {
    name: string
    block: string
    args: Value[]
    result?: Range
    yields?: boolean
}

// Order is the LLBITV1 flash ABI. Only synchronous, non-retaining calls.
export const calls: readonly Call[] = [
    { name: "basic.pause", block: "pause (ms)", args: [duration], yields: true },
    { name: "basic.clearScreen", block: "clear screen", args: [] },
    { name: "basic.showIcon", block: "show icon, ms", args: [[0, 5], duration], yields: true },
    { name: "basic.showString", block: "show string, interval ms", args: ["text", interval] },
    { name: "basic.showNumber", block: "show number, interval ms", args: [int32, interval] },
    { name: "led.plot", block: "plot x y", args: [pixel, pixel] },
    { name: "led.unplot", block: "unplot x y", args: [pixel, pixel] },
    { name: "led.toggle", block: "toggle x y", args: [pixel, pixel] },
    { name: "led.point", block: "point x y", args: [pixel, pixel], result: bool },
    { name: "led.plotBrightness", block: "plot x y brightness", args: [pixel, pixel, byte] },
    { name: "led.setBrightness", block: "set brightness", args: [byte] },
    { name: "led.brightness", block: "brightness", args: [], result: byte },
    { name: "input.buttonIsPressed", block: "button is pressed", args: [[1, 3]], result: bool },
    { name: "input.logoIsPressed", block: "logo is pressed", args: [], result: bool },
    { name: "input.temperature", block: "temperature (C)", args: [], result: int32 },
    { name: "input.lightLevel", block: "light level", args: [], result: byte },
    { name: "input.runningTime", block: "running time (ms)", args: [], result: int32 },
    { name: "input.acceleration", block: "acceleration (mg)", args: [[0, 2]], result: int32 },
]

export function describe(value: Value): string {
    if (value === "text") return "text literal"
    return value === int32 ? "i32" : `${value[0]}..${value[1]}`
}
