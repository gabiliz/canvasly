# 0009. Hash passwords at the minimum OWASP recommends

- **Status:** Accepted
- **Date:** 2026-12-24

## Context

A password hash is slow on purpose, so that a leaked database is expensive to attack. The same cost is paid at every sign-in. We used the defaults of the `argon2` package: 64 MiB, 3 passes and 4 threads.

We measured the API in Docker on an M2 Pro. Limited to 0.1 CPU and 512 MB, which is what the free plan of Render has, one sign-in took 3.8 s, and five at once took 27 s. Meanwhile everyone with an open board waits too, because they share that CPU.

Average of 15 hashes, with a limit of 0.5 CPU:

| Hash                                  | CPU time | Time to answer | Memory |
| ------------------------------------- | -------: | -------------: | -----: |
| argon2id, 64 MiB, 3 passes, 4 threads |   367 ms |         873 ms | 64 MiB |
| argon2id, 19 MiB, 2 passes, 1 thread  |    21 ms |          41 ms | 19 MiB |

## Decision

Use argon2id with 19 MiB, 2 passes and 1 thread, the minimum in the [OWASP cheat sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html). The values are written in the code, so an update of the package cannot change them.

Each hash carries its own cost, so older ones still work. A sign-in with the right password replaces a hash of another cost. If that fails, the sign-in goes on and the next one tries again.

## Consequences

- **Signing in is faster on a small server.** With 0.1 CPU and 512 MB, three single sign-ins took 0.4, 0.7 and 2.0 s, and five at once took 2.9 s. The memory peak of the API with five sign-ups at once went from 318 MB to 181 MB.
- **Guessing passwords from a leaked database is cheaper than before**, though still within the recommendation. The limits on sign-in attempts and the minimum length of 10 characters stay.
- **Raising the cost later is one edit**, for a server with more CPU. Accounts move to it as people sign in.
- **Until an account with an older hash signs in, its answers take longer** than those for an unknown email, which reveals that it exists. Only development databases have such accounts, because nothing was deployed before this.
