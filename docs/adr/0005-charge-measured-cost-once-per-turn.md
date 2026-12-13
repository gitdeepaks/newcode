# Credits are charged at measured cost, once per turn

A Turn costs its user what its model calls cost the provider, at $0.02 a Credit, rounded up once to whole Credits. The server records every model call as a `UsageRecord` and sends Polar a single event when the Turn ends, is stopped, or is found abandoned. We chose this because the flat 1 Credit per request it replaces charged a ten-tool Turn ten times over, whatever the model, and charged the same for a $0.0001 call as for a $6 one.

A Turn is identified by the id of the user Message that starts it. The CLI already sends that id with every request and the server already stores it, so no separate `turnId` crosses the wire and older CLIs are billed correctly too.

## Considered Options

- **Flooring each charge at the model's `minimumCredits`**, as the sprint plan first said: the minimums cover the dearest possible call, so an ordinary $0.005 call would cost 79 Credits. `minimumCredits` is instead what a user must have to start a Turn, and is never charged.
- **Adding the 70% target margin to the price**: left out for now, so a Credit sold for $0.02 buys $0.02 of provider cost. The margin would be one factor in `creditsForUsage`.
- **Charging every request and rounding up each**: simpler, with no Turn to track, but a Turn of many small calls pays the rounding many times.
- **Making suggestions opt-in**: they cost about $0.0001 each, less than the choice is worth to a user. They are metered instead.

## Consequences

- A Turn whose model never answers has no `UsageRecord`, so it costs nothing.
- Compactions and suggestions wait for the Session's next reply, whose Turn pays for them. They never cause a charge of their own.
- A call the user stops midway is **estimated**, because providers report no count for one: the history sent, with what was sent before priced as cached, plus a token per four characters received. The estimate leans low, and the record is marked `estimated`.
- The CLI runs tools, so the server can't see a Turn being abandoned during one. The user's next Turn charges it: at once in the same Session, after an hour in another. Until then it counts as spent when credit is checked.
- Starting a Turn takes `minimumCredits`; going on takes 1 Credit. A Turn can therefore overdraw a balance, by one call at most.
- Event ids are `<turn>:<credits already charged>`. Polar counts an id once, so a charge is safe to resend after a crash or an outage.
- A Session's budget is checked when a Turn starts, so the last Turn can go past it.
