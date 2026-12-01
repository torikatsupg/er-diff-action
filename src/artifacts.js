import { DefaultArtifactClient } from '@actions/artifact';

/**
 * Uploads one file as a non-zipped artifact and returns its URL.
 * @param {{path: string, retentionDays: number, rootDir: string, repoUrl: string, runId: number}} a
 */
export async function uploadImage({ path, retentionDays, rootDir, repoUrl, runId }) {
  const client = new DefaultArtifactClient();
  const { id } = await client.uploadArtifact('ignored-with-skipArchive', [path], rootDir, {
    retentionDays,
    skipArchive: true,
  });
  if (id == null) throw new Error(`Artifact upload of ${path} returned no id`);
  return `${repoUrl}/actions/runs/${runId}/artifacts/${id}`;
}
