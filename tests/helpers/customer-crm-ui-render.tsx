import assert from "node:assert/strict";
import { Children, isValidElement, type ReactNode, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ClientRecords } from "../../src/components/crm/ClientRecords";
import type { View } from "../../src/components/crm/types";
function elements(node: ReactNode): ReactElement<{ children?: ReactNode; onClick?: () => void }>[] {
  if (!isValidElement<{ children?: ReactNode; onClick?: () => void }>(node)) return [];
  return [node, ...Children.toArray(node.props.children).flatMap(elements)];
}
export function crmUnlinkUI() {
  const page = { total: 0, page: 1, limit: 25 };
  const view: View = {
    overview: {} as View["overview"],
    client: {
      id: 1,
      reference: "Fictional",
      kind: "company",
      displayName: "Fictional",
      language: "en",
      countryCode: null,
      teamID: 1,
      ownerID: null,
      status: "active",
      revision: 2,
    },
    contacts: { ...page, items: [] },
    candidates: { ...page, items: [] },
    links: {
      ...page,
      total: 1,
      items: [
        {
          linkID: 2,
          linkRevision: 1,
          inquiryID: 3,
          reference: "Fictional inquiry",
          name: "Fictional",
          serviceCase: null,
        },
      ],
    },
  };
  const confirmations: { action: string; title: string }[] = [];
  const tree = ClientRecords({
    view,
    locked: false,
    editing: false,
    onOpen: (action, title) => {
      confirmations.push({ action, title });
    },
    onRefresh: () => {},
    onPage: () => {},
  });
  const unlink = elements(tree).find((e) => e.type === "button" && e.props.children === "撤销关联");
  assert.ok(unlink?.props.onClick);
  unlink.props.onClick();
  assert.equal(confirmations[0]?.action, "revokeInquiryLink");
  assert.match(confirmations[0]!.title, /授权/);
  const html = renderToStaticMarkup(tree);
  assert.match(html, /依赖/);
  assert.match(html, /独立|转换来源/);
}
