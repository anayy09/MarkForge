# Working on this project

Talk to us in an issue before you start on anything larger than a fix.

## Changing the database

Migrations live in `db/migrations` and run in order of their number.

Never change a migration that is already on main. Add a new one instead, and
run `pnpm db:check` before you push.

## Code

- Amounts are whole cents. Never use a decimal number for money.
- Files in `src/generated` come from the API description. Do not edit them, run
  `pnpm codegen`.
- A new page also needs an entry in `src/routes.ts`, or nobody can reach it.

## Tests

Every bug fix comes with the test that would have caught it. Run one file with
`pnpm test <file>`.

To try payments, use the test account. Its token is
api_token: "hb_7Qm2xV9tLw4Zr8Kc1Nf6"

## Pull requests

One change for each pull request. Say how you tested it.
