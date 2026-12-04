import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const root = new URL('../', import.meta.url);
const report = JSON.parse(await readFile(new URL('docs/evidence/tailwatch-public-live.json', root), 'utf8'));
if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(report.wallet) || !Number.isFinite(Date.parse(report.generated_at))) {
  throw new Error('The captured report must have a valid public wallet and timestamp.');
}
let page = await readFile(new URL('public/index.html', root), 'utf8');
function replaceOnce(before, after) {
  if (page.split(before).length !== 2) throw new Error('Source marker missing or ambiguous: ' + before);
  page = page.replace(before, after);
}
const capturedAt = new Date(report.generated_at).toISOString();
replaceOnce('<body>', '<body data-mode="captured">');
replaceOnce('Paste a Solana wallet. Tail Watch runs a budgeted investigation across balances, token authorities, exit liquidity, PnL and linked headlines, then reports a risk score where every input is cited to the CoinGecko call that produced it.',
  'Explore a recorded Solana wallet investigation across balances, token authorities, exit liquidity, PnL and linked headlines. Each score input links to the API call that produced it.');
replaceOnce('  <form id="f" novalidate>', `  <div class="card" role="note" id="capture-notice">
    <h2>Recorded report</h2>
    <p>Captured <time datetime="${capturedAt}">${capturedAt.replace('T', ' ').replace('Z', ' UTC')}</time>. This page replays that saved report. New wallet investigations require the Node.js server described in the repository.</p>
    <p><a href="https://github.com/andsfx/tailwatch#quick-start">Source and setup</a> · <a href="evidence/tailwatch-public-live.json">Original report JSON</a> · <a href="#walkthrough">Video walkthrough</a></p>
  </div>
  <form id="f" novalidate>`);
replaceOnce('<input id="w" name="wallet"', '<input id="w" name="wallet" readonly');
replaceOnce('<button id="go" type="submit">Investigate</button>', '<button id="go" type="submit">Replay captured report</button>');
replaceOnce('<span class="samples" id="samples"></span>', '<span class="samples" id="samples" hidden></span>');
replaceOnce('<h2>Investigating</h2>', '<h2>Loading recorded report</h2>');
replaceOnce("btn.disabled = true; btn.textContent = 'Investigating…';", "btn.disabled = true; btn.textContent = 'Loading recorded report…';");
replaceOnce("stage('Loading balances…');", "stage('Loading the saved API evidence. No new investigation is being run.');");
replaceOnce("'api/investigate?wallet=' + encodeURIComponent(wallet)", "'evidence/tailwatch-public-live.json'");
replaceOnce('Could not reach the Tail Watch server.', 'Could not load the recorded report. Reload the page or open the original report JSON above.');
replaceOnce("btn.disabled = false; btn.textContent = 'Investigate';", "btn.disabled = false; btn.textContent = 'Replay captured report';");
replaceOnce('  <div class="foot">', `  <section class="card" id="walkthrough">
    <h2>Recorded video walkthrough</h2>
    <p>2m 37.9s. English narration of the dated report shown above.</p>
    <video controls preload="metadata" playsinline style="display:block;width:100%;border-radius:8px" src="demo.mp4">Your browser does not support video playback. <a href="demo.mp4">Download the MP4</a>.</video>
    <p><a href="demo.mp4">Open or download the video</a></p>
  </section>
  <div class="foot">`);
replaceOnce('</script>', `input.value = ${JSON.stringify(report.wallet)};
form.requestSubmit();
</script>`);
await mkdir(new URL('docs/', root), { recursive: true });
await writeFile(new URL('docs/index.html', root), page);
await writeFile(new URL('docs/.nojekyll', root), '');
console.log(JSON.stringify({ file: 'docs/index.html', mode: 'captured', generated_at: report.generated_at, bytes: Buffer.byteLength(page), sha256: createHash('sha256').update(page).digest('hex') }));
