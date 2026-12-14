import { z } from "zod"

// The app runs under a strict CSP without 'unsafe-eval'. Zod v4's JIT probe
// calls Function("") at module init, which triggers a CSP violation (and is
// blocked) even though the probe is caught. Disable JIT schema compilation
// before any validation schema is constructed.
z.config({ jitless: true })

export { z }
