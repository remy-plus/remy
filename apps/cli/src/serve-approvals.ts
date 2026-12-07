// GET /api/approvals and DELETE /api/approvals/<tool>: the standing approvals ("always allow")
// list, and taking one back. The file only names tools; the policy in core decides whether a name
// counts (a tool that spends money or cannot be undone is ignored even if it is in the file), so
// this route shows and removes names and nothing more.
import type { ApprovalsStore } from './approvals.ts';
import { guard, HttpFail, type Mount, methodNotAllowed, ok } from './serve-mount.ts';

export interface ApprovalsDeps {
  approvals: ApprovalsStore;
}

export function createApprovalsMount(d: ApprovalsDeps): Mount {
  return guard(async ({ method, parts }) => {
    if (parts[0] !== 'approvals') return undefined;
    if (parts.length === 1) {
      if (method !== 'GET') return methodNotAllowed('GET');
      const s = d.approvals.load();
      return ok({
        entries: s.entries.map((e) => ({ tool: e.tool, ...(e.since && { since: e.since }) })),
        ...(s.note && { note: s.note }),
      });
    }
    if (method !== 'DELETE') return methodNotAllowed('DELETE');
    // A tool name may itself hold '/', so everything after /api/approvals is the name.
    let tool: string;
    try {
      tool = parts
        .slice(1)
        .map((p) => decodeURIComponent(p))
        .join('/');
    } catch {
      throw new HttpFail(400, 'That tool name is not written correctly.');
    }
    if (!d.approvals.remove(tool)) throw new HttpFail(404, 'There is no such always-allowed tool.');
    return ok();
  });
}
