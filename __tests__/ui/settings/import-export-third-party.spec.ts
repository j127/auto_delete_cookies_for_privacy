/**
 * Part of Auto-Delete Cookies for Privacy, a fork of Cookie AutoDelete.
 * Copyright (c) 2026 j127. Licensed under MIT (see LICENSE).
 */

/**
 * A rule's "Keep third-party cookies stored under this site" option (#692)
 * travels through export and import as the rule's firstPartyOnly field:
 * the export writes it as saved, the import brings it back, and cleanup
 * after the import keeps and cleans the same cookies. An export without
 * the field (older versions, Cookie AutoDelete) imports with the option
 * on, as before.
 */
import { addExpressions } from "@/redux/actions";
import { lists as listsReducer } from "@/redux/reducers";
import { initialState } from "@/redux/state";
import { isSafeToClean, prepareCookie } from "@/services/cleanup-service";
import { ListType } from "@/typings/enums";
import { ReduxConstants } from "@/typings/redux-constants";
import { planExpressionImport } from "@/ui/settings/import-plan";

const youtube: Expression = {
  cleanSiteData: [],
  cookieNames: [],
  expression: "*.youtube.com",
  id: "rule-yt",
  listType: ListType.WHITE,
  storeId: "default",
};
const x: Expression = {
  cleanSiteData: [],
  cookieNames: [],
  expression: "*.x.com",
  firstPartyOnly: true,
  id: "rule-x",
  listType: ListType.WHITE,
  storeId: "default",
};

/** What the Export button writes: the lists object as JSON. */
const exportLists = (lists: StoreIdToExpressionList): string =>
  JSON.stringify(lists, null, 2);

/**
 * What the Import button sets off: the plan, then the background's
 * addExpressions thunk (which fills options from the list's default
 * options), then the reducer.
 */
const importInto = (
  existing: StoreIdToExpressionList,
  file: string
): StoreIdToExpressionList => {
  const plan = planExpressionImport(JSON.parse(file), existing);
  expect(plan.errors).toEqual([]);
  let lists = existing;
  // The thunk only ever dispatches plain ADD_EXPRESSIONS actions here.
  const dispatch = (action: { type: string; payload: Expression[] }) => {
    expect(action.type).toBe(ReduxConstants.ADD_EXPRESSIONS);
    lists = listsReducer(lists, action as never);
  };
  addExpressions(plan.additions)(dispatch as never, () => ({
    ...initialState,
    lists,
  }));
  return lists;
};

const cookieOf = (
  domain: string,
  topLevelSite?: string
): CookiePropertiesCleanup =>
  prepareCookie({
    domain,
    hostOnly: false,
    httpOnly: false,
    name: "sid",
    path: "/",
    sameSite: "no_restriction",
    secure: true,
    session: false,
    storeId: "0",
    value: "v",
    ...(topLevelSite && { partitionKey: { topLevelSite } }),
  });

/** A YouTube cookie of a player embedded on x.com. */
const embedded = cookieOf(".youtube.com", "https://x.com");
const youtubeOwn = cookieOf(".youtube.com");
const xOwn = cookieOf(".x.com");

const keeps = (
  lists: StoreIdToExpressionList,
  props: CookiePropertiesCleanup
): boolean =>
  !isSafeToClean({ ...initialState, lists }, props, {
    greyCleanup: false,
    ignoreOpenTabs: true,
    openTabDomains: {},
  }).cleanCookie;

const ruleFor = (lists: StoreIdToExpressionList, expression: string) =>
  (lists.default ?? []).find((e) => e.expression === expression);

describe("export and import of firstPartyOnly (#692)", () => {
  beforeEach(() => {
    global.browser.i18n.getMessage.mockImplementation((key: string) => key);
  });

  it("writes the option into the export file as saved", () => {
    const file = JSON.parse(exportLists({ default: [youtube, x] }));
    expect(file.default[1].firstPartyOnly).toBe(true);
    expect("firstPartyOnly" in file.default[0]).toBe(false);
  });

  it("brings it back on import", () => {
    const imported = importInto({}, exportLists({ default: [youtube, x] }));
    expect(ruleFor(imported, "*.x.com")?.firstPartyOnly).toBe(true);
    expect(ruleFor(imported, "*.youtube.com")?.firstPartyOnly).toBe(undefined);
  });

  it("keeps and cleans the same cookies after a round trip", () => {
    const before = { default: [youtube, x] };
    const after = importInto({}, exportLists(before));
    for (const props of [embedded, youtubeOwn, xOwn]) {
      expect(keeps(after, props)).toBe(keeps(before, props));
    }
    expect(keeps(after, embedded)).toBe(false);
    expect(keeps(after, youtubeOwn)).toBe(true);
    expect(keeps(after, xOwn)).toBe(true);
  });

  it("survives a second round trip unchanged", () => {
    const once = importInto({}, exportLists({ default: [youtube, x] }));
    const twice = importInto({}, exportLists(once));
    expect(ruleFor(twice, "*.x.com")?.firstPartyOnly).toBe(true);
  });

  it("reads an export without the field, like Cookie AutoDelete's, with the option on", () => {
    const upstream = JSON.stringify({
      default: [
        {
          expression: "*.youtube.com",
          id: "cad-1",
          listType: "WHITE",
          storeId: "default",
        },
        {
          expression: "*.x.com",
          id: "cad-2",
          listType: "WHITE",
          storeId: "default",
        },
      ],
    });
    const imported = importInto({}, upstream);
    expect(keeps(imported, embedded)).toBe(true);
  });

  it("keeps an explicit false over default options that turn the option off", () => {
    const defaults: Expression = {
      expression: "_Default:WHITE",
      firstPartyOnly: true,
      id: "default-white",
      listType: ListType.WHITE,
      storeId: "default",
    };
    const imported = importInto(
      { default: [defaults] },
      exportLists({
        default: [
          { ...x, firstPartyOnly: false },
          { ...youtube, expression: "*.example.com", id: "rule-ex" },
        ],
      })
    );
    // Saved as false: the rule's own choice wins.
    expect(ruleFor(imported, "*.x.com")?.firstPartyOnly).toBe(false);
    // Not saved at all: it starts from the default options, like the
    // rule's other options do.
    expect(ruleFor(imported, "*.example.com")?.firstPartyOnly).toBe(true);
  });
});
