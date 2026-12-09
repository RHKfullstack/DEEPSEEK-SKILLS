# Change plan - one block per hardening change

A hardening change that cannot be reversed in minutes is not a hardening change, it is an outage
waiting for a date. Fill one block **before** applying the change, and the result **after** measuring.

- Working sheet: `.work/<run>/out/change-plan.md` (a draft; the run sink, not the repository).
- The record: the rollback command and the result are transcribed into `LC-ROLLBACK` and the matching
  finding row in `docs/security/hardening-register.json`. **The register is what the gate checks.**
- One block per change. A block without a runnable rollback command is not approved, whatever else it
  contains.

## Block template - copy per change

```text
CHANGE-<n>
  Control it closes : <rule id from the scan, e.g. HOST-SSHD-ROOT> / <LC- id if it is a live control>
  Register row      : <fingerprint or rule + file:line, as it appears in hardening-register.json>
  What changes      : one sentence, what property of the system becomes different
  Exact command(s)  : the command as it was run, with its arguments and its shell
  Blast radius      : what stops working if this is wrong (name the user-visible behaviour)
  Rollback command  : the exact inverse, runnable as written, with the same shell
  Rollback cost     : seconds / minutes / requires a reboot / requires a window
  Verify command    : the command that re-reads the EFFECTIVE state after the change
  Verify expected   : the output that proves the control is now in place
  Window / approval : when, and who approved it
  Applied at        : timestamp
  Result            : PASS | FAIL | REVERTED, with the observed verify output
```

## Worked shape of a rollback line

A rollback must be a command, not a direction. "Re-enable password auth" is not a rollback;
`sed -i 's/^PasswordAuthentication no/PasswordAuthentication yes/' /etc/ssh/sshd_config && sshd -t && systemctl reload sshd`
is one. The inverse must be taken from the value the baseline recorded (`CONTROL-BASELINE.md` row 9),
not from memory, because the value you are restoring is exactly what you are about to destroy.

## The five checks before a block runs

1. **The baseline exists.** `CONTROL-BASELINE.md` has the pre-change value for this property, with a
   timestamp earlier than the change. No before value, no proof of change.
2. **The rollback was read aloud and is runnable.** It names the same service, the same file and the
   same shell as the change. If it depends on a backup, that backup was restore-tested
   (`LC-RECOVERY`), not merely configured.
3. **The blast radius is named.** "Nothing" is acceptable only when the change is additive (a new
   firewall rule that only permits, a new log sink). Anything that removes or closes needs a smoke
   suite run immediately after (`LC-ROLLBACK`).
4. **There is a break-glass path.** No change may remove the last way in for an administrator; the
   emergency account is named, owned and monitored (`LC-IDENTITY`).
5. **The verify command reads effective state.** `sshd -T`, `nginx -T`, `kubectl get -o yaml`,
   `Get-NetFirewallProfile` - never the file that was just edited. A file and the running service
   disagree whenever a cloud-init, container entrypoint or config-management run rewrites it on boot.

## Blocked blocks - record, do not proceed

| Situation | What the block says |
|---|---|
| The change would restart a service with no window | `BLOCKED: no window; rollback cost = restart` |
| The rollback needs a credential that is only on the host being changed | `BLOCKED: rollback cannot be run from outside the blast radius` |
| The change removes the last admin path | `BLOCKED: break-glass removal; needs a documented replacement first` |
| The verify command needs a host you cannot reach | `BLOCKED: verify unreachable; harden nothing you cannot re-measure` |
