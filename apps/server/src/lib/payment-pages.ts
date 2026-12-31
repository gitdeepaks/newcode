import { html } from "hono/html";

/** Where the browser ends after a payment: the user goes on in the terminal. */
export const paymentReceivedPage = page(
  "Payment received",
  html`<p>Thank you. Your credits are on their way.</p>
    <p>
      Return to newcode in your terminal and run <code>/usage</code> to see
      them. It can take a minute.
    </p>`,
);

/** The way back from a checkout that wasn't finished. */
export const paymentCancelledPage = page(
  "No payment was made",
  html`<p>
      You left the checkout, and nothing was charged. You can close this page.
    </p>
    <p>
      To buy credits later, run <code>/upgrade</code> in newcode.
    </p>`,
);

function page(title: string, body: ReturnType<typeof html>) {
  return html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>${title} · newcode</title>
        <style>
          :root {
            color-scheme: light dark;
          }
          body {
            max-width: 32rem;
            margin: 20vh auto 0;
            padding: 0 1.5rem;
            font: 1.125rem/1.6 system-ui, sans-serif;
          }
          h1 {
            font-size: 1.75rem;
            line-height: 1.2;
          }
          code {
            padding: 0.1em 0.4em;
            border: 1px solid;
            border-radius: 0.3em;
          }
        </style>
      </head>
      <body>
        <main>
          <h1>${title}</h1>
          ${body}
        </main>
      </body>
    </html>`;
}
