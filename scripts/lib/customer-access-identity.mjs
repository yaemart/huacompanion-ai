export async function verifyRestoreIdentity(client, url, runID) {
  const r = (
    await client.query(
      "SELECT current_user AS role,current_database() AS name,current_setting('data_directory') AS directory," +
        "current_setting('server_version_num')::int AS version,shobj_description(oid,'pg_database') AS owner " +
        "FROM pg_database WHERE datname=current_database()",
    )
  ).rows[0];
  if (
    !r ||
    r.role !== "crm_owner" ||
    r.name !== url.pathname.slice(1) ||
    r.directory !== process.env.CRM_CLUSTER_ROOT ||
    r.version < 150000 ||
    r.version >= 160000 ||
    r.owner !== "hua-crm-restore:" + runID
  )
    throw Error("Restore run ownership rejected");
}
