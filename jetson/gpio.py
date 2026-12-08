"""측정 단말과 실기 점검에서 공용으로 쓰는 GPIO 동작."""

from time import monotonic

DEBOUNCE_SECONDS = 0.04
BUZZER_FREQUENCIES = (500, 1000, 2000)


class ButtonDebounce:
    """접점이 안정된 뒤 LOW 입력을 누름 한 번으로 전달한다."""

    def __init__(self, released, now):
        self.released = released
        self.candidate = released
        self.changed_at = now

    def update(self, released, now):
        if released != self.candidate:
            self.candidate = released
            self.changed_at = now
        if self.candidate != self.released and now - self.changed_at >= DEBOUNCE_SECONDS:
            self.released = self.candidate
            return not self.released
        return False


def toggle_tone(gpio, pin, active_low, frequency, seconds, wait):
    off, on = (gpio.HIGH, gpio.LOW) if active_low else (gpio.LOW, gpio.HIGH)
    half_period = 0.5 / frequency
    started = monotonic()
    deadline = started + seconds
    cycles = 0
    while monotonic() < deadline:
        gpio.output(pin, on)
        if wait(half_period):
            break
        gpio.output(pin, off)
        if wait(half_period):
            break
        cycles += 1
    return cycles / (monotonic() - started)
