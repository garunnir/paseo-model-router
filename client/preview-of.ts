import type { PreviewSnapshot } from "../shared/route.ts";

/**
 * A preview says which saved policy it was computed from. The screens go by that, never by when it was asked for or
 * when it arrived: the policy can be saved again, here or on another client, while an answer is on its way.
 */
export const isPreviewOf = (revision: string | null, preview: PreviewSnapshot | undefined): boolean =>
  preview !== undefined && preview.policyRevision === revision;

/** The answer to keep as the preview of `revision`. One computed from another policy is refused, to be asked again. */
export function previewOf(revision: string | null, answer: PreviewSnapshot): PreviewSnapshot {
  if (!isPreviewOf(revision, answer)) throw new Error("라우터 설정이 그사이 바뀌어 미리보기를 다시 읽습니다.");
  return answer;
}
