@ While button A is down, show a heart. Otherwise clear the screen.
poll:
    movs r0, #Button.A
    bl input.buttonIsPressed
    cmp r0, #0
    beq clear
    movs r0, #IconNames.Heart
    movs r1, #50
    bl basic.showIcon
    b poll
clear:
    bl basic.clearScreen
    movs r0, #50
    bl basic.pause
    b poll
