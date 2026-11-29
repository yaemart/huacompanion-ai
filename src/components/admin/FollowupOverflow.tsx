export function FollowupOverflow({ hasMore }: { hasMore: boolean }) {
  return hasMore ? (
    <p>
      跟进事项仅显示前50项，请在<a href="/admin/collections/inquiries">客户咨询</a>或
      <a href="/crm-center">客户档案</a>继续核对。
    </p>
  ) : null;
}
