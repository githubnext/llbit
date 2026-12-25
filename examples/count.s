@ Scroll GO, then count from five to one.
    adr r0, "GO"
    movs r1, #100
    bl basic.showString
    movs r4, #5
count:
    mov r0, r4
    movs r1, #150
    bl basic.showNumber
    movs r0, #250
    bl basic.pause
    subs r4, #1
    cmp r4, #0
    bne count
    bl basic.clearScreen
