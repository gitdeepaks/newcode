# Credits are charged from measured cost, once per turn

A Turn costs its user what its model calls cost the provider, divided by (1 − gross margin), at $0.02 a Credit, rounded up once to whole Credits. The margin is 50% (`TARGET_GROSS_MARGIN` in `models.ts`), chosen on 2026-12-13 to be revisited once there is real usage. The server records every model call as a `UsageRecord` and sends Polar a single event when the Turn ends, is stopped, or is found abandoned. We chose this because the flat 1 Credit per request it replaces charged a ten-tool Turn ten times over, whatever the model, and charged the same for a $0.0001 call as for a $6 one.

The balance limits the reply. Before each request the server works out the longest reply the user's Credits can pay for, on top of what will be sent, and gives the provider that as its output limit. So the last Credits of a pack can be spent, and a Turn doesn't overdraw.

A Turn is identified by the id of the user Message that starts it. The CLI already sends that id with every request and the server already stores it, so no separate `turnId` crosses the wire and older CLIs are billed correctly too.

## Considered Options

- **Flooring each charge at the dearest possible call**, as the sprint plan first said: an ordinary $0.005 call on Claude Sonnet 5.5 would cost 79 Credits.
- **Requiring Credits for the dearest possible call before a Turn**: how this first shipped. It stranded the end of every pack: at a 50% margin, the last 157 Credits couldn't start a Sonnet Turn that usually costs 1 to 3.
- **A small capped overdraft**: nothing would be cut off, but the cap only holds if the reply is limited too, and whoever never buys again never pays.
- **A lower output limit for everyone**: brings back the truncated files that C2 fixed, for users with plenty of Credit too.
- **Charging every request and rounding up each**: simpler, with no Turn to track, but a Turn of many small calls pays the rounding many times.
- **Making suggestions opt-in**: they cost about $0.0001 each, less than the choice is worth to a user. They are metered instead.

## Consequences

- A Turn whose model never answers has no `UsageRecord`, so it costs nothing.
- Compactions and suggestions wait for the Session's next reply, whose Turn pays for them. They never cause a charge of their own.
- A call the user stops midway is **estimated**, because providers report no count for one: the history sent, with what was sent before priced as cached, plus a token per four characters received. The estimate leans low, and the record is marked `estimated`.
- The CLI runs tools, so the server can't see a Turn being abandoned during one. The user's next Turn charges it: at once in the same Session, after an hour in another. Until then it counts as spent when credit is checked.
- Starting a Turn takes Credits for what will be sent plus an 8,000-token reply; going on takes 1,000 tokens' worth. Context is priced as if none of it were cached, so a long Session needs more to continue than it will probably use.
- A reply can be cut off when Credits run low. The CLI warns before the Turn, and says afterwards which file was not changed. The Turn ends there: neither the server nor the CLI tries the call again.
- A balance can still be overdrawn in two ways: Turns running in parallel each see all of it, and the size of text no provider has counted yet is an estimate. The estimate leans high.
- Users see Credits, never provider cost. `UsageRecord.costUsd` and the cost sent to Polar stay the provider's, so the real margin can be measured.
- Event ids are `<turn>:<credits already charged>`. Polar counts an id once, so an event is safe to resend, as long as it is the same event. An event without Credits (see below) has the id of its first `UsageRecord` in place of the Credits, because the next charge needs another id.
- An event is saved on its Turn (`Turn.pendingCharge`) before it is sent, and cleared once Polar has it (added 2026-12-25). So charges that overlap, and retries after a crash, an outage or a lost answer, send the same event. Usage that arrives meanwhile goes into the next one. Before, each charge built its own event: two could have one id and different contents, and what only the second held was lost. No transaction is open while Polar is called.
- A Session's budget is checked when a Turn starts and before each fix round (ADR-0015), so the last of them can go past it.
- A Turn that goes on after a failed check sends Polar a second event: the first charge was made when the model stopped. The Turn's total is the same.
- Each event reports only the tokens and cost that no earlier one did (`UsageRecord.reportedAt`), so adding up `costUsd` over events gives the real provider cost. A Fix Round too cheap for a Credit sends an event with 0 Credits, for its cost.
