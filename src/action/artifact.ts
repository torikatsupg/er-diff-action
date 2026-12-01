import { DefaultArtifactClient } from '@actions/artifact'
import type { UploadOptions } from './type.ts'

/** Uploads one file as a non-zipped artifact and returns its URL. */
export const uploadImage = async ({
  path,
  retentionDays,
  rootDir,
  repoUrl,
  runId,
}: UploadOptions) => {
  const client = new DefaultArtifactClient()
  // With skipArchive the name is ignored: the artifact takes the file's own name.
  const { id } = await client.uploadArtifact('ignored-with-skipArchive', [path], rootDir, {
    retentionDays,
    skipArchive: true,
  })
  if (id == null) {
    throw new Error(`Artifact upload of ${path} returned no id`)
  }

  return `${repoUrl}/actions/runs/${runId}/artifacts/${id}`
}
