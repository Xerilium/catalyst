/**
 * Largest stdout/stderr (64 MB) any synchronous child-process call may buffer.
 * Large PRs (hundreds of files) exceed Node's 1 MB default.
 * @req FR:playbook-actions-git/github-pr-get.large-pr
 */
export const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;
