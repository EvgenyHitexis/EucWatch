# Riding app improvement (#84)

The acceptance record for feature #84, "Improve the architecture, code and
screens of the riding app". Every check used controlled transports, manual
clocks, synthetic Storage and, for the laptop page, headless Chrome. **No real
wheel, horn or watch was used**: nothing was scanned, connected, written,
sounded or installed.

## How to run the checks

```bash
./scripts/setup.sh
./scripts/check.sh                              # unit tests, watch suites, the comparison, the acceptance tests
EUCWATCH_BROWSER_CHECKS=1 ./scripts/check.sh    # adds launch smoke and the browser flows
```

## Checked with controlled transports

| Criteria | What checks them |
| --- | --- |
| AC1, AC2, AC3, AC7, AC8, AC9, AC11 on the watch or both copies | `tests/acceptance/accept_watch.cjs` |
| AC3, AC4, AC5, AC6, AC7 on the laptop | `tests/acceptance/test_accept_laptop.py` |
| AC19 | `watch/tests/parity.cjs` with the rides in `tests/parity/` |
| AC10, AC12, AC13, AC14, AC16, AC17, AC18 | the unit tests, watch suites and browser flows of their tickets, not an acceptance test of their own |

The comparison plays each ride on the watch's Application and on the laptop's,
compares the listed view fields after every step and names the first difference.
Its rides cover riding, wheel battery, alerts, horn, navigation and sleep, the
30 second hold into recovery, alert editing, preset editing and applying a
preset. It still passes over two things on purpose: times that differ far below
a microsecond, and the watch counting vibration events in a bounded history. It
reads a refusal reason without Espruino's leading `Error: `.

A wheel lost before the first subscription (now "Connection failed: Lost during
connecting" on both copies) is in no ride. It was checked once with a throwaway
script on the watch's fake radio, not by a kept test.

## Differences left between the copies

None is reached by a ride.

- With the Preset editor left open behind the alert editor, the watch drops the
  preset's refusal when the alert editor acts; the laptop application keeps it.
  Only the watch has a way there (its Connect wheel row).
- With the alert editor open, the watch ignores the `sleep` action; the laptop
  application would accept it. The alert editor has no Sleep screen button.
- The laptop's refusal of a preset name keeps a long dash in "1–24" in its view
  data; its screen draws a plain dash, as the watch does.

## Not yet checked

- Anything on the real watch or the real wheel.
- The memory the larger watch files use on the watch.
- How the alert blocks and the small failure lines look in the watch's real font.
- The restart after repeated errors, and the hardware safety timer.
- The keyboard and a real screen reader on the laptop page (AC15). No automated
  check presses keys or reads the page aloud.
- That the recovery startup (`boot.js`) and the app work as installed: they must
  be installed as a matching pair.
