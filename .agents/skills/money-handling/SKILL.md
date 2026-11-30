---
name: money-handling
description: Use for any code that stores, calculates, validates or displays money in NovaBank.
---

# Rules

- Money is an integer count of minor units (paise) stored as `BIGINT` / `BigInt` (or serialized as integer/string where JSON cannot represent `BigInt` safely). Never use `float` or floating-point `Number` arithmetic for amounts.
- Every amount travels with an explicit ISO currency code (`INR` for now).
- Validate all incoming amounts as positive integers (`> 0n`) at API and schema boundaries.
- Convert to a display string (e.g., `₹1,234.50`) only at the UI edge using `Intl.NumberFormat('en-IN', { style: 'currency', currency })`.
- Any rounding (interest, fee splits, percentage calculations) must go through the shared `roundHalfEven` helper in `packages/shared` and be covered by unit tests.
