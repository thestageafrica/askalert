/** How anyone can work a finished draw out again. The same words on the results page and in the app. */
export function CheckSteps() {
  return (
    <ol className="list-decimal space-y-2 pl-5 text-sm text-foreground">
      <li><b>The promise.</b> Before the first ticket we publish the mark (SHA-256) of a sealed number, the seed. After the draw we show the seed. Its SHA-256 must be that mark.</li>
      <li><b>The ticket list.</b> When tickets lock we publish the mark of the whole list. Take the ticket numbers, joined by commas with no spaces. The SHA-256 must be the tickets hash.</li>
      <li><b>The public number.</b> It comes from drand, a public service that AskAlert does not run. Get the value of the round from api.drand.sh. It must be the value shown. If it could not be had, the results page says so.</li>
      <li><b>The ticket that was drawn.</b> Write the seed, the tickets hash and the public number one after the other. Take the SHA-256 and read it as one large number. Divide by the number of tickets. The remainder is the place in the list, counted from 0.</li>
      <li><b>If a prize is passed on,</b> it goes to the next ticket in the list that belongs to someone else. After the last ticket comes the first.</li>
    </ol>
  );
}
