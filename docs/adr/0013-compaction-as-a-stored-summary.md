# Compaction is a stored summary over untouched history

When a Session's context reaches the model's Context Budget, the server has a cheap model of the same provider summarize the older history into a fixed structure (objective, requirements, decisions, work state, next move, relevant files). The summary is stored as a system-role Message that names the point where history kept word for word begins, and `buildModelContext` starts from the latest one. No stored Message is changed or deleted. We chose this so long Sessions keep working at a bounded cost, while the user still sees everything that happened and a bad summary can be traced.

## Considered Options

- **Pruning old tool outputs only (Day 2)**: needs no model call, but loses what the agent learned from those outputs and still grows without limit. It stays as the fallback when a summary fails.
- **Summarizing in the CLI**: the client could then rewrite what the model is told, and the server would have to trust it. The server reads Compactions from its own database and ignores system messages a client sends.
- **Triggering at 80% of the model's window**, as the sprint plan first said: on a 1M-token model that is 800,000 tokens per request, and on Haiku it leaves too little room for the reply. The trigger is the Context Budget instead (80,000 tokens on Haiku 5.5, whose price rises fivefold past 100,000; 120,000 on the other models), and the meter's percentage is of that budget.
- **Sending the summary with system authority**: it is distilled from files and command output, which may contain instructions. It goes to the model as a user message inside `<conversation_summary>`, and the model is told to trust the user's own words and the files over it.

## Consequences

- A summary can be wrong or miss something, and the agent then acts on it. Requirements are quoted rather than paraphrased to limit this.
- The request that triggers a Compaction waits for it (about 5 to 10 seconds) and loses its prompt cache once.
- Compaction calls are part of the Session's cost (`Session.totalCostUsd`). They are not charged as Credits until per-token billing (sprint Day 5).
- Old history must stay stored for as long as the Session exists.
