import {
  parseMenuCatalogDraftStateV1,
  parseMenuCatalogStateV1,
  parsePublishMenuCatalogDraftCommandV1,
  parseSaveMenuCatalogCommandV1,
  parseSaveMenuCatalogDraftCommandV1,
  type BranchScope,
  type MenuCatalogDraftStateV1,
  type MenuCatalogStateV1,
  type PublishMenuCatalogDraftCommandV1,
  type SaveMenuCatalogCommandV1,
  type SaveMenuCatalogDraftCommandV1,
} from "@super-restaurant/shared-types";

export async function getMenuCatalog(
  accessToken: string,
  apiBaseUrl: string,
  scope: BranchScope,
): Promise<MenuCatalogStateV1 | undefined> {
  const query = new URLSearchParams({ branchId: scope.branchId, restaurantId: scope.restaurantId });
  return request(
    accessToken,
    `${apiBaseUrl}/api/v1/catalog/menu?${query.toString()}`,
    "GET",
    undefined,
    parseMenuCatalogStateV1,
  );
}

export async function saveMenuCatalog(
  accessToken: string,
  apiBaseUrl: string,
  input: unknown,
): Promise<MenuCatalogStateV1 | undefined> {
  const command = parseSaveMenuCatalogCommandV1(input);
  if (command === undefined) return undefined;
  return request(accessToken, `${apiBaseUrl}/api/v1/catalog/menu`, "PUT", command, parseMenuCatalogStateV1);
}

export async function getMenuCatalogDraft(
  accessToken: string,
  apiBaseUrl: string,
  scope: BranchScope,
): Promise<MenuCatalogDraftStateV1 | undefined> {
  const query = new URLSearchParams({ branchId: scope.branchId, restaurantId: scope.restaurantId });
  return request(
    accessToken,
    `${apiBaseUrl}/api/v1/catalog/menu/draft?${query.toString()}`,
    "GET",
    undefined,
    parseMenuCatalogDraftStateV1,
  );
}

export async function saveMenuCatalogDraft(
  accessToken: string,
  apiBaseUrl: string,
  input: unknown,
): Promise<MenuCatalogDraftStateV1 | undefined> {
  const command = parseSaveMenuCatalogDraftCommandV1(input);
  if (command === undefined) return undefined;
  return request(accessToken, `${apiBaseUrl}/api/v1/catalog/menu/draft`, "PUT", command, parseMenuCatalogDraftStateV1);
}

export async function publishMenuCatalogDraft(
  accessToken: string,
  apiBaseUrl: string,
  input: unknown,
): Promise<MenuCatalogStateV1 | undefined> {
  const command = parsePublishMenuCatalogDraftCommandV1(input);
  if (command === undefined) return undefined;
  return request(accessToken, `${apiBaseUrl}/api/v1/catalog/menu/publish`, "POST", command, parseMenuCatalogStateV1);
}

export async function deleteMenuCatalogDraft(
  accessToken: string,
  apiBaseUrl: string,
  input: { readonly scope: BranchScope; readonly expectedRevision: number },
): Promise<MenuCatalogDraftStateV1 | undefined> {
  return request(accessToken, `${apiBaseUrl}/api/v1/catalog/menu/draft`, "DELETE", input, parseMenuCatalogDraftStateV1);
}

async function request<T>(
  accessToken: string,
  url: string,
  method: "DELETE" | "GET" | "POST" | "PUT",
  body: SaveMenuCatalogCommandV1 | SaveMenuCatalogDraftCommandV1 | PublishMenuCatalogDraftCommandV1 | { readonly scope: BranchScope; readonly expectedRevision: number } | undefined,
  parse: (value: unknown) => T | undefined,
): Promise<T | undefined> {
  let response: Response;
  try {
    const init: RequestInit = {
      cache: "no-store",
      headers: {
        authorization: `Bearer ${accessToken}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      method,
    };
    if (body !== undefined) init.body = JSON.stringify(body);
    response = await fetch(url, init);
  } catch {
    return undefined;
  }
  if (!response.ok) return undefined;
  try {
    return parse(await response.json());
  } catch {
    return undefined;
  }
}
