// Call the locked request service directly. Do not consult a running browser or daemon.
import { createOpenWebSearchRuntime } from '../node_modules/open-websearch/build/runtime/createRuntime.js';

const [engine, query, limit] = process.argv.slice(2);
const data = await createOpenWebSearchRuntime().services.search.execute({
  query, engines: [engine], limit: Number(limit), searchMode: 'request'
});
console.log(JSON.stringify({ status: 'ok', data }));
