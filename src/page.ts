/** How a trip through the connect link can end. Each has a page here and a private reply in Discord. */
export type ConnectResult =
  | `joined`
  | `noSteam`
  | `privateLibrary`
  | `wrongAccount`
  | `declined`
  | `failed`
  | `over`
  | `full`
  | `expired`;

const TEXT: Readonly<Record<ConnectResult, readonly [string, string]>> = {
  joined: [
    `You're in!`,
    `Head back to Discord. The game list will be posted there.`
  ],
  noSteam: [
    `No Steam account found`,
    `There's no Steam account on your Discord profile. I've sent the steps to add one to you in Discord.`
  ],
  privateLibrary: [
    `Your Steam library is private`,
    `I've sent the steps to change that to you in Discord.`
  ],
  wrongAccount: [
    `That's a different account`,
    `This browser is signed in to another Discord account than the one that pressed the button. Switch accounts, then press "I'm in" again.`
  ],
  declined: [`No problem`, `Nothing was read. You can close this page.`],
  failed: [
    `Something went wrong`,
    `Head back to Discord, wait a minute, and press "I'm in" again.`
  ],
  over: [`This check-in is over`, `Catch the next one!`],
  full: [`This check-in is full`, `Catch the next one!`],
  expired: [
    `This link has expired`,
    `Links work once, for ten minutes. Head back to Discord and press "I'm in" for a new one.`
  ]
};

/** The page a player lands on after Discord's consent page. Holds only fixed text, so nothing from the URL can reach it. */
export const resultPage = (result: ConnectResult): Response => {
  const [title, body] = TEXT[result];
  return new Response(
    `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>${title}</title>
<style>
:root { color-scheme: light dark; font: 1.125rem/1.5 system-ui, sans-serif }
body { max-width: 28rem; margin: 20vh auto; padding: 0 1.5rem }
</style>
</head>
<body>
<h1>${title}</h1>
<p>${body}</p>
</body>
</html>`,
    {
      headers: {
        "Content-Type": `text/html; charset=utf-8`,
        "Content-Security-Policy": `default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'`,
        // The address of this page holds a sign-in code. It is spent by now, but it still should not be kept or passed on.
        "Cache-Control": `no-store`,
        "Referrer-Policy": `no-referrer`
      }
    }
  );
};
