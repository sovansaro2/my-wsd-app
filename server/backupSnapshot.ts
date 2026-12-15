import { tables, digest, makeBackup } from '../shared/backup';
import { completeRead } from '../shared/completeRead';

export async function readBackup(client: any) {
  const read = async () =>
    Object.fromEntries(
      await Promise.all(
        tables.map(async (table) => {
          const fields =
            table === 'profiles'
              ? 'id,user_code,full_name,latin_name,email,role,phone_number,address,created_at'
              : '*';
          return [table, await completeRead(client.from(table).select(fields, { count: 'exact' }))];
        }),
      ),
    );
  // Two complete reads catch concurrent drift without claiming snapshot isolation.
  const first = await read();
  if ((await digest(first)) !== (await digest(await read()))) throw Error('Snapshot changed');
  return makeBackup(first);
}
