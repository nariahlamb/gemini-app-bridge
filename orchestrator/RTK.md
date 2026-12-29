# RTK (Rust Token Killer) Windows 11 Reference

## Installation Summary

- **Executable Path:** `%USERPROFILE%\.local\bin\rtk.exe`
- **Version:** `rtk 1.4.0` (installed via GitHub Release `v1.4.0` `rtk-oss-x86_64-pc-windows-msvc.zip`; `winget` was skipped/rejected under elevated administrator context for user-scoped packages)
- **User `PATH`:** Not modified — `%USERPROFILE%\.local\bin` was already present in User `PATH`.
- **Global Hooks:** `rtk init -g` was **intentionally NOT run** (Claude Code / Codex hooks were left untouched).

## Safe Read-Only Commands

Use RTK selectively on noisy read-only inspection commands where compacted summaries are desirable:

- `rtk git ...` (e.g., `rtk git status`, `rtk git log`, `rtk git diff`)
- `rtk rg ...` (ripgrep search summaries)
- `rtk find "*" "<path>"` (compact file/directory listing)
- `rtk test ...` (test runner output compaction)
- `rtk err ...` (error/build diagnostic filtering)

> **Windows path quoting note:** If your user home path contains an apostrophe (e.g. `C:\Users\alice'dev`), always double-quote paths in `pwsh` (never single-quote paths containing `'`) or use `-LiteralPath` in PowerShell cmdlets.

## Redlines (Never Wrap with RTK)

Do **not** wrap any of the following with `rtk`:

- **File edits or writes** (or any mutating filesystem/state operations)
- **Inline code / heredocs:** `python -c`, heredocs (`<<EOF`, `@' ... '@`)
- **Shell pipelines & redirections:** commands using pipes (`|`) or redirects (`>`, `>>`, `<`)
- **Machine-readable output:** commands passing `--json`, `--porcelain`, or structured output flags consumed by scripts/parsers
- **Audit / forensic logs:** full raw logs or diagnostic traces where line-exact fidelity is required
- **Incompatible/unreliable Windows commands:** `rtk tree`, `rtk ls`, `rtk grep` on Windows (use `rtk find` / `rtk rg` instead)
