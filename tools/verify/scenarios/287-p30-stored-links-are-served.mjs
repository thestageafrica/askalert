import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export const title = 'Links that older function bodies still write are repaired when the notification is saved';

const ID = '11111111-1111-4111-8111-111111111111';

export const tests = [
  {
    // packages/emails email-rules.test.ts lets migrations 133, 181 and 182 name these shapes because of this repair.
    name: 'the chat and help shapes written by migrations 133, 181 and 182 are stored as pages the app serves',
    async run({ admin }) {
      const id = randomUUID();
      await admin.query('insert into auth.users (id, email) values ($1, $2)', [id, `${id}@verify.test`]);
      for (const [written, stored] of [
        [`/app/chat/${ID}`, `/app/chat/open/?id=${ID}`],
        ['/vendor/help/', '/app/help/'],
      ]) {
        const row = await admin.query(
          `insert into public.notifications (user_id, event_type, title, body, url)
           values ($1, 'link_probe', 't', 'b', $2) returning url`,
          [id, written],
        );
        assert.equal(row.rows[0].url, stored);
      }
    },
  },
];
