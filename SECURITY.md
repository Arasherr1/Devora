# Security and release policy

Private development only. Report issues privately to the repository owner with affected revision, configuration, sanitized steps and impact. Do not post credentials or source code in public reports. Isolate affected nodes, revoke sessions, rotate exposed keys and preserve redacted audit evidence. Reproduce and test the fix before restoring access.

Read [threat model](docs/security/threat-model.md). Do not expose local login, database, compute or administration to the Internet. Never process unknown repositories on the development daemon. Public multi-tenant release is blocked until hardened isolation, real resource enforcement, OAuth, network policies, authenticated previews, tenant isolation and restore drills pass in the target environment. No runtime is escape-proof.
