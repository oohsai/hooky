# Hooky

Hooky is a public SaaS for automation pipelines. A user builds a pipeline as a graph (DAG) of steps. Each run has logs and timing.

## Decisions

- Name: Hooky. Use an original brand. Do not copy the Apple Shortcuts look.
- Triggers: webhook, cron, inbound email, RSS and API polling.
- Actions: email, HTTP request, Slack, Discord, Telegram, outbound webhook.
- Pipeline model: full DAG. Steps can run in parallel and join.
- Scope: orchestrate external tools. Do not run user code.
- Stack: few services. Postgres holds data and the queue. Do not add Kafka.
- Hosting: one VPS with Docker Compose and a TLS proxy.
- Billing: free tier first. Keep quotas in the data model. Add Stripe later.

## Model choice for subagents

The main session model plans, designs and reviews. Use the Agent tool `model` field to pick a model for each subagent.

| Task | Model |
| --- | --- |
| Run engine, DAG logic, queue, security review | `opus` or the main model |
| Routine code: UI, CRUD routes, integrations, tests, migrations | `sonnet` |
| Search, file listing, log reading, formatting, simple edits | `haiku` |

Rules:

1. Pick the cheapest model that can do the task well.
2. Move up one model when a subagent fails twice on the same task.
3. Do not spawn a subagent when you can finish the task in one or two tool calls.
4. Give each subagent a complete prompt. It does not see this conversation.
5. Review the output of each subagent before you accept it.
6. Do not start a subagent unless the user asks for one or names an agent type.

## Rules

- Never commit unless the user asks.
- Use `bun` as the package manager.
- Run build, lint and tests after each change.
- Ask before you add a dependency.
- Never print or commit secrets.
