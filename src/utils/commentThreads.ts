export interface ThreadableComment {
  id: string;
  author: string;
  authorId?: string;
  text: string;
  isOfficial?: boolean;
  parentCommentId?: string;
  replyToAuthorId?: string;
  replyToAuthorName?: string;
  createdAt: string;
}

export interface CommentThreadGroup<T extends ThreadableComment> {
  root: T;
  replies: T[];
}

export interface ActiveReplyState {
  rootCommentId: string;
  replyToCommentId: string;
  replyToAuthorId?: string;
  replyToAuthorName: string;
  excerpt: string;
}

export function sanitizeReplyToTarget(replyTo?: {
  parentCommentId?: string;
  replyToAuthorId?: string;
  replyToAuthorName?: string;
}): {
  parentCommentId?: string;
  replyToAuthorId?: string;
  replyToAuthorName?: string;
} {
  const rawParentId = replyTo?.parentCommentId?.trim() || '';
  const parentCommentId = /^[a-zA-Z0-9_-]{1,128}$/.test(rawParentId)
    ? rawParentId
    : undefined;
  if (!parentCommentId) return {};

  const rawAuthorId = replyTo?.replyToAuthorId?.trim() || '';
  const replyToAuthorId = /^[a-zA-Z0-9_-]{1,128}$/.test(rawAuthorId)
    ? rawAuthorId
    : undefined;

  const rawAuthorName = (replyTo?.replyToAuthorName || '').trim().slice(0, 80);
  const replyToAuthorName = rawAuthorName || undefined;

  return {
    parentCommentId,
    ...(replyToAuthorId ? { replyToAuthorId } : {}),
    ...(replyToAuthorName ? { replyToAuthorName } : {}),
  };
}

/**
 * Groups flat comments into 1-level threads:
 * - Top-level comments stay ordered with official comments pinned first, then chronological.
 * - Replies (`parentCommentId`) attach chronologically beneath their root parent comment.
 * - Orphan replies (whose parent wasn't returned in the slice) fall back to top-level so nothing disappears.
 */
export function buildCommentThreads<T extends ThreadableComment>(
  comments: T[]
): CommentThreadGroup<T>[] {
  if (comments.length === 0) return [];

  const byId = new Map<string, T>();
  for (const c of comments) {
    byId.set(c.id, c);
  }

  // Resolve the root ancestor id (clamped against cycles) so replies-to-replies stay 1-level deep
  const resolveRootId = (comment: T): string | undefined => {
    let currentParentId = comment.parentCommentId;
    if (!currentParentId) return undefined;
    const visited = new Set<string>([comment.id]);
    while (currentParentId && !visited.has(currentParentId)) {
      visited.add(currentParentId);
      const parent = byId.get(currentParentId);
      if (!parent) {
        // Parent is outside the current window; keep currentParentId only if another comment shares it?
        // Otherwise treat as orphan top-level so it remains visible.
        return undefined;
      }
      if (!parent.parentCommentId) {
        return parent.id;
      }
      currentParentId = parent.parentCommentId;
    }
    return undefined;
  };

  const repliesByRoot = new Map<string, T[]>();
  const topLevel: T[] = [];

  for (const comment of comments) {
    if (!comment.parentCommentId) {
      topLevel.push(comment);
      continue;
    }
    const rootId = resolveRootId(comment);
    if (!rootId) {
      topLevel.push(comment);
      continue;
    }
    const bucket = repliesByRoot.get(rootId);
    if (bucket) {
      bucket.push(comment);
    } else {
      repliesByRoot.set(rootId, [comment]);
    }
  }

  const byTimeAsc = (a: T, b: T) =>
    new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();

  topLevel.sort((a, b) => {
    const aIsOfficialTop = Boolean(a.isOfficial && !a.parentCommentId);
    const bIsOfficialTop = Boolean(b.isOfficial && !b.parentCommentId);
    if (aIsOfficialTop && !bIsOfficialTop) return -1;
    if (!aIsOfficialTop && bIsOfficialTop) return 1;
    return byTimeAsc(a, b);
  });

  return topLevel.map((root) => {
    const replies = repliesByRoot.get(root.id) || [];
    replies.sort(byTimeAsc);
    return { root, replies };
  });
}
