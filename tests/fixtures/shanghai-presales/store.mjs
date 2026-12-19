// Only these four in-memory collections can be accessed by this exercise.
const collections = [
  "support-conversations",
  "support-messages",
  "support-runs",
  "content-published",
];

function matches(row, where = {}) {
  return Object.entries(where).every(([field, condition]) => {
    if (field === "and") return condition.every((part) => matches(row, part));
    return Object.entries(condition).every(([operator, value]) => {
      if (operator === "equals") return row[field] === value;
      if (operator === "greater_than") return row[field] > value;
      if (operator === "less_than") return row[field] < value;
      if (operator === "in") return value.includes(row[field]);
      throw Error("Unexpected fixture query " + operator);
    });
  });
}

export function memoryPayload(snapshots) {
  const rows = Object.fromEntries(collections.map((name) => [name, []]));
  rows["content-published"] = structuredClone(snapshots);
  let snapshot;
  const find = ({ collection, where, limit }) => {
    const matched = rows[collection].filter((row) => matches(row, where));
    const docs = matched.slice(0, limit ?? matched.length);
    if (docs.length < matched.length && collection === "content-published")
      throw Error("Fixture pagination");
    return { docs: structuredClone(docs), totalDocs: matched.length, hasNextPage: false };
  };
  const rowByID = ({ collection, id }) => {
    const row = rows[collection].find((r) => r.id === id);
    if (!row) throw Error("Missing fixture row in " + collection);
    return row;
  };
  const payload = {
    db: {
      beginTransaction() {
        if (snapshot) throw Error("Unexpected nested transaction");
        snapshot = structuredClone(rows);
        return 1;
      },
      sessions: {
        1: {
          db: {
            execute(sql) {
              if (
                ![
                  "SELECT pg_advisory_xact_lock(726280)",
                  "SELECT pg_advisory_xact_lock(726271)",
                ].includes(sql)
              )
                throw Error("Unexpected SQL in offline fixture");
            },
          },
        },
      },
      commitTransaction() {
        snapshot = undefined;
      },
      rollbackTransaction() {
        Object.assign(rows, snapshot);
        snapshot = undefined;
      },
    },
    findGlobal({ slug }) {
      if (slug !== "support-settings") throw Error("Unexpected global");
      return { textChat: true, aiReception: true };
    },
    find,
    count: (options) => ({ totalDocs: find(options).totalDocs }),
    findByID: (options) => structuredClone(rowByID(options)),
    create({ collection, data }) {
      const row = { id: rows[collection].length + 1, createdAt: new Date().toISOString(), ...data };
      rows[collection].push(row);
      return structuredClone(row);
    },
    update(options) {
      return structuredClone(Object.assign(rowByID(options), options.data));
    },
  };
  return { rows, payload };
}
