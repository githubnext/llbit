// Source of the precompiled CODAL image, not part of the TypeScript build.
#include "MicroBit.h"

namespace {
MicroBit board;
constexpr uintptr_t program = 0x20000;
constexpr unsigned capacity = 256;

void pauseMs(unsigned ms) { board.sleep(ms); }
void clearScreen() { board.display.image.clear(); }
void plot(int x, int y) { board.display.image.setPixelValue(x, y, 255); }
void unplot(int x, int y) { board.display.image.setPixelValue(x, y, 0); }
int point(int x, int y) { return board.display.image.getPixelValue(x, y) > 0; }
void toggle(int x, int y) { point(x, y) ? unplot(x, y) : plot(x, y); }
void setBrightness(int b) { board.display.setBrightness(b); }
int brightness() { return board.display.getBrightness(); }
void plotBrightness(int x, int y, int b) {
    board.display.setDisplayMode(DISPLAY_MODE_GREYSCALE);
    board.display.image.setPixelValue(x, y, b);
}

void showIcon(unsigned icon, unsigned ms) {
    // Five rows, most significant bit on the left.
    static const uint8_t rows[][5] = {
        {10, 31, 31, 14, 4}, {0, 10, 14, 4, 0}, {0, 1, 2, 20, 8},
        {17, 10, 4, 10, 17}, {0, 10, 0, 17, 14}, {0, 10, 0, 14, 17},
    };
    if (icon >= sizeof(rows) / sizeof(rows[0])) return;
    for (int y = 0; y < 5; ++y)
        for (int x = 0; x < 5; ++x)
            board.display.image.setPixelValue(x, y, rows[icon][y] & (16 >> x) ? 255 : 0);
    board.sleep(ms);
}

void displayText(ManagedString text, int interval) {
    if (text.length() == 1)
        board.display.printChar(text.charAt(0), interval * 5);
    else
        board.display.scroll(text, interval);
}
void showNumber(int n, int interval) { displayText(ManagedString(n), interval); }
void showString(uintptr_t address, int interval) {
    // Accept only a bounded, terminated literal in the application flash slot.
    if (address < program || address >= program + capacity) return;
    auto text = reinterpret_cast<const char *>(address);
    for (unsigned i = 0; i <= 32 && address + i < program + capacity; ++i) {
        if (!text[i]) {
            if (i) displayText(ManagedString(text, i), interval);
            return;
        }
    }
}

int buttonIsPressed(int button) {
    if (button == 1) return board.buttonA.isPressed();
    if (button == 2) return board.buttonB.isPressed();
    return board.buttonAB.isPressed();
}
int logoIsPressed() { return board.logo.isPressed(); }
int temperature() { return board.thermometer.getTemperature(); }
int lightLevel() { return board.display.readLightLevel(); }
int runningTime() { return board.systemTime(); }
int acceleration(int axis) {
    if (axis == 0) return board.accelerometer.getX();
    if (axis == 1) return board.accelerometer.getY();
    return board.accelerometer.getZ();
}

// This table is read from flash by the linker, never by generated code.
struct Exports {
    char magic[8];
    uintptr_t entry, size;
    uintptr_t calls[18];
};
const Exports abi = {"LLBITV1", program, capacity, {
    (uintptr_t)pauseMs, (uintptr_t)clearScreen, (uintptr_t)showIcon,
    (uintptr_t)showString, (uintptr_t)showNumber,
    (uintptr_t)plot, (uintptr_t)unplot, (uintptr_t)toggle, (uintptr_t)point,
    (uintptr_t)plotBrightness, (uintptr_t)setBrightness, (uintptr_t)brightness,
    (uintptr_t)buttonIsPressed, (uintptr_t)logoIsPressed, (uintptr_t)temperature,
    (uintptr_t)lightLevel, (uintptr_t)runningTime, (uintptr_t)acceleration,
}};
}

int main() {
    board.init();
    const volatile Exports &exports = abi;
    const uintptr_t entry = exports.entry;
    if (*reinterpret_cast<const uint16_t *>(entry) == 0xb5f8) // push {r3-r7, lr}
        reinterpret_cast<void (*)()>(entry | 1)();
    release_fiber();
}
