# exclusions.md - every national scheme the product must integrate

An exclusion that blocks login but not marketing is the default this file exists to prevent.

| Market | Scheme | Operator | Integration | Check points | On hit | Evidence |
|---|---|---|---|---|---|---|
| UK | GAMSTOP | industry-funded multi-operator scheme (not a state register) | API | register, login, deposit, marketing send | deny + suppress | |
| DE | OASIS | state-run | API | login, deposit | deny | |
| NL | CRUKS | state-run | API | login, deposit | deny | |
| SE | Spelpaus | state-run | API | login, deposit | deny | |
| DK | ROFUS | state-run | API | login, deposit | deny | |
| ES | RGIAJ | state-run | API | login, deposit | deny | |
| BE | EPIS | state-run | API | login, deposit | deny | |
| AU | BetStop | state-run | API | login, deposit | deny | |

Rules:

- the check runs **at the send** for marketing, not as a filter on a list afterwards;
- a scheme unavailable to third parties is stated as such with the reason, never silently skipped;
- `markets.json` `exclusion_scheme` names the scheme for that market; this file says how it is wired.
