/**
 * @jest-environment jsdom
 */
import * as React from "react";
import { fireEvent, render, waitFor } from "@testing-library/react";
import { Provider } from "react-redux";
import { createStore } from "redux";
import { initialState } from "@/redux/state";
import { ReduxConstants } from "@/typings/redux-constants";
import { ListType, SiteDataType } from "@/typings/enums";
import ExpressionOptions from "@/ui/common-components/ExpressionOptions";

const baseExpression: Expression = {
  expression: "example.com",
  id: "exp1",
  listType: ListType.WHITE,
  storeId: "default",
};

const siteDataKeepKeys = [
  "keepCacheText",
  "keepIndexedDBText",
  "keepLocalStorageText",
  "keepPluginDataText",
  "keepServiceWorkersText",
];

describe("ExpressionOptions", () => {
  beforeEach(() => {
    global.browser.i18n.getMessage.mockImplementation((key: string) => key);
    global.browser.cookies.getAll.mockResolvedValue([]);
  });

  const renderOptions = (expression: Expression) => {
    const reducer = jest.fn<(state: State | undefined, action: any) => State>(
      () => initialState
    );
    const store = createStore(reducer);
    const view = render(
      <Provider store={store}>
        <ExpressionOptions expression={expression} />
      </Provider>
    );
    const dispatchedActions = () =>
      reducer.mock.calls.map(([, action]) => action);
    return { ...view, dispatchedActions };
  };

  // Real checkbox inputs since #40; checked state lives on the element.
  const isChecked = (container: HTMLElement, id: string) =>
    (container.querySelector(`[id="${id}"]`) as HTMLInputElement).checked;

  it("renders a keep checkbox per site-data type plus keep-all-cookies", () => {
    const { getByText } = renderOptions(baseExpression);
    siteDataKeepKeys.forEach((key) => getByText(key));
    getByText("keepAllCookiesText");
    expect(console.error).not.toHaveBeenCalled();
  });

  it("uses the grey-list wording for greylisted expressions", () => {
    const { getByText } = renderOptions({
      ...baseExpression,
      listType: ListType.GREY,
    });
    siteDataKeepKeys.forEach((key) => getByText(`${key.slice(0, -4)}GreyText`));
    getByText("keepAllCookiesGreyText");
  });

  it("shows site-data types listed in cleanSiteData as unchecked keeps", () => {
    const { container } = renderOptions({
      ...baseExpression,
      cleanSiteData: [SiteDataType.CACHE],
    });
    // The keep-checkbox is inverted: a cleaned type renders unchecked.
    expect(isChecked(container, "exp1-cleanCache")).toBe(false);
    expect(isChecked(container, "exp1-cleanIndexedDB")).toBe(true);
    expect(isChecked(container, "exp1-cleanLocalStorage")).toBe(true);
  });

  it("hides the site-data checkboxes for file: expressions", () => {
    const { getByText, queryByText } = renderOptions({
      ...baseExpression,
      expression: "file:///home/user/",
    });
    getByText("keepAllCookiesText");
    siteDataKeepKeys.forEach((key) => {
      expect(queryByText(key)).toBeNull();
    });
  });

  it("toggling a site-data keep checkbox dispatches the updated expression", () => {
    const addRender = renderOptions(baseExpression);
    fireEvent.click(addRender.getByText("keepCacheText"));
    expect(addRender.dispatchedActions()).toContainEqual({
      payload: { ...baseExpression, cleanSiteData: [SiteDataType.CACHE] },
      type: ReduxConstants.UPDATE_EXPRESSION,
    });
    addRender.unmount();

    const removeRender = renderOptions({
      ...baseExpression,
      cleanSiteData: [SiteDataType.CACHE],
    });
    fireEvent.click(removeRender.getByText("keepCacheText"));
    expect(removeRender.dispatchedActions()).toContainEqual({
      payload: { ...baseExpression, cleanSiteData: [] },
      type: ReduxConstants.UPDATE_EXPRESSION,
    });
  });

  it("unchecking keep-all-cookies dispatches cleanAllCookies=false and fetches cookies", async () => {
    const { getByText, dispatchedActions } = renderOptions(baseExpression);
    fireEvent.click(getByText("keepAllCookiesText"));
    expect(dispatchedActions()).toContainEqual({
      payload: { ...baseExpression, cleanAllCookies: false },
      type: ReduxConstants.UPDATE_EXPRESSION,
    });
    await waitFor(() => {
      // "default" is translated to the raw Chrome store id "0";
      // partitionKey: {} keeps TCP/CHIPS partitioned cookies visible in
      // the name list (#317).
      expect(global.browser.cookies.getAll).toHaveBeenCalledWith({
        domain: "example.com",
        partitionKey: {},
        storeId: "0",
      });
    });
  });

  it("maps a private-list expression to the raw incognito store id", async () => {
    const { getByText } = renderOptions({
      ...baseExpression,
      storeId: "private",
    });
    fireEvent.click(getByText("keepAllCookiesText"));
    await waitFor(() => {
      expect(global.browser.cookies.getAll).toHaveBeenCalledWith({
        domain: "example.com",
        partitionKey: {},
        storeId: "1",
      });
    });
  });

  it("keep-all-cookies mirrors cleanAllCookies (undefined counts as kept)", () => {
    const keptRender = renderOptions(baseExpression);
    expect(isChecked(keptRender.container, "exp1-cleanAllCookies")).toBe(true);

    const dropRender = renderOptions({
      ...baseExpression,
      cleanAllCookies: false,
    });
    expect(isChecked(dropRender.container, "exp1-cleanAllCookies")).toBe(false);
  });

  it("lists kept and browser cookie names when cleanAllCookies is false", async () => {
    global.browser.cookies.getAll.mockResolvedValue([
      { domain: "example.com", name: "sessionid", path: "/", storeId: "0" },
    ]);
    const expression: Expression = {
      ...baseExpression,
      cleanAllCookies: false,
      cookieNames: ["keepme"],
    };
    const { findByText, getByText, container, dispatchedActions } =
      renderOptions(expression);
    await findByText("sessionid");
    getByText("keepme");
    expect(global.browser.cookies.getAll).toHaveBeenCalledWith({
      domain: "example.com",
      partitionKey: {},
      storeId: "0",
    });
    expect(isChecked(container, "true-exp1-keepme")).toBe(true);
    expect(isChecked(container, "false-exp1-sessionid")).toBe(false);

    fireEvent.click(getByText("sessionid"));
    expect(dispatchedActions()).toContainEqual({
      payload: { ...expression, cookieNames: ["keepme", "sessionid"] },
      type: ReduxConstants.UPDATE_EXPRESSION,
    });

    fireEvent.click(getByText("keepme"));
    expect(dispatchedActions()).toContainEqual({
      payload: { ...expression, cookieNames: [] },
      type: ReduxConstants.UPDATE_EXPRESSION,
    });
  });
});

// A rule can keep cookie names typed in by hand, and patterns like auth_*
// (#539).
describe("ExpressionOptions cookie-name patterns", () => {
  const expression: Expression = {
    ...baseExpression,
    cleanAllCookies: false,
    cookieNames: ["theme", "auth_*"],
  };
  const siteCookie = (name: string) => ({
    domain: "example.com",
    name,
    path: "/",
    storeId: "0",
  });

  beforeEach(() => {
    global.browser.i18n.getMessage.mockImplementation(
      (key: string, subs?: string | string[]) =>
        subs === undefined
          ? key
          : [key, ...(Array.isArray(subs) ? subs : [subs])].join(" ")
    );
    global.browser.cookies.getAll.mockResolvedValue([
      siteCookie("auth_b2"),
      siteCookie("auth_a1"),
      siteCookie("theme"),
      siteCookie("tracker"),
    ]);
  });

  const renderOptions = (exp: Expression) => {
    const reducer = jest.fn<(state: State | undefined, action: any) => State>(
      () => initialState
    );
    const view = render(
      <Provider store={createStore(reducer)}>
        <ExpressionOptions expression={exp} />
      </Provider>
    );
    const dispatchedActions = () =>
      reducer.mock.calls.map(([, action]) => action);
    return { ...view, dispatchedActions };
  };
  const checkbox = (container: HTMLElement, id: string) =>
    container.querySelector(`[id="${id}"]`) as HTMLInputElement;

  it("shows a saved pattern and the site's cookies it covers", async () => {
    const { container, findByText, getByText } = renderOptions(expression);
    await findByText("cookieNamePatternCoversText auth_a1, auth_b2");
    getByText("auth_*");
    expect(checkbox(container, "pattern-exp1-auth_*").checked).toBe(true);
  });

  it("says when a pattern covers none of the site's cookies", async () => {
    const { findByText } = renderOptions({
      ...expression,
      cookieNames: ["nothing_*"],
    });
    await findByText("cookieNamePatternCoversNoneText");
  });

  it("shows a cookie a pattern covers as kept by it, and locks its box", async () => {
    const { container, findByText } = renderOptions(expression);
    await findByText("auth_a1");
    const covered = checkbox(container, "false-exp1-auth_a1");
    expect(covered.checked).toBe(true);
    expect(covered.disabled).toBe(true);
    expect((covered.closest("label") as HTMLElement).textContent).toContain(
      "cookieNameKeptByPatternText auth_*"
    );
    const uncovered = checkbox(container, "false-exp1-tracker");
    expect(uncovered.checked).toBe(false);
    expect(uncovered.disabled).toBe(false);
    expect(checkbox(container, "true-exp1-theme").checked).toBe(true);
  });

  it("removes a pattern when its box is unticked", async () => {
    const { findByText, dispatchedActions } = renderOptions(expression);
    fireEvent.click(await findByText("auth_*"));
    expect(dispatchedActions()).toContainEqual({
      payload: { ...expression, cookieNames: ["theme"] },
      type: ReduxConstants.UPDATE_EXPRESSION,
    });
  });

  it("adds a typed pattern, trimmed, and clears the field", async () => {
    const { container, getByText, dispatchedActions } =
      renderOptions(expression);
    const input = container.querySelector(
      '[id="exp1-addCookieName"]'
    ) as HTMLInputElement;
    expect(input.getAttribute("aria-label")).toBe("cookieNameAddLabel");
    expect(input.placeholder).toBe("cookieNameAddPlaceholder");
    const button = getByText("cookieNameAddButton") as HTMLButtonElement;
    expect(button.disabled).toBe(true);

    fireEvent.change(input, { target: { value: "  *_csrf " } });
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    expect(dispatchedActions()).toContainEqual({
      payload: { ...expression, cookieNames: ["theme", "auth_*", "*_csrf"] },
      type: ReduxConstants.UPDATE_EXPRESSION,
    });
    await waitFor(() => expect(input.value).toBe(""));
  });

  it("adds a plain name by pressing Enter", () => {
    const { container, dispatchedActions } = renderOptions(expression);
    const input = container.querySelector(
      '[id="exp1-addCookieName"]'
    ) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "later_cookie" } });
    fireEvent.submit(input.closest("form") as HTMLFormElement);
    expect(dispatchedActions()).toContainEqual({
      payload: {
        ...expression,
        cookieNames: ["theme", "auth_*", "later_cookie"],
      },
      type: ReduxConstants.UPDATE_EXPRESSION,
    });
  });

  it("does not add a blank or duplicate entry", () => {
    const { container, dispatchedActions } = renderOptions(expression);
    const input = container.querySelector(
      '[id="exp1-addCookieName"]'
    ) as HTMLInputElement;
    const form = input.closest("form") as HTMLFormElement;
    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.submit(form);
    fireEvent.change(input, { target: { value: "auth_*" } });
    fireEvent.submit(form);
    expect(
      dispatchedActions().filter(
        (action) => action.type === ReduxConstants.UPDATE_EXPRESSION
      )
    ).toEqual([]);
    expect(input.value).toBe("");
  });

  it("hides the add field while all cookies are kept", () => {
    const { container } = renderOptions(baseExpression);
    expect(container.querySelector('[id="exp1-addCookieName"]')).toBeNull();
  });

  it("escapes a real asterisk when a cookie is ticked, so it stays one name", async () => {
    global.browser.cookies.getAll.mockResolvedValue([siteCookie("odd*name")]);
    const exp = { ...expression, cookieNames: [] };
    const { findByText, dispatchedActions } = renderOptions(exp);
    fireEvent.click(await findByText("odd*name"));
    expect(dispatchedActions()).toContainEqual({
      payload: { ...exp, cookieNames: ["odd\\*name"] },
      type: ReduxConstants.UPDATE_EXPRESSION,
    });
  });

  it("shows an escaped entry as the cookie it names, ticked", async () => {
    global.browser.cookies.getAll.mockResolvedValue([siteCookie("odd*name")]);
    const exp = { ...expression, cookieNames: ["odd\\*name"] };
    const { container, findByText, dispatchedActions } = renderOptions(exp);
    await findByText("odd*name");
    expect(checkbox(container, "true-exp1-odd*name").checked).toBe(true);
    fireEvent.click(checkbox(container, "true-exp1-odd*name"));
    expect(dispatchedActions()).toContainEqual({
      payload: { ...exp, cookieNames: [] },
      type: ReduxConstants.UPDATE_EXPRESSION,
    });
  });
});

// Cleanup keeps a cookie partitioned under ANOTHER site only while a rule
// also keeps that site (#511), so the editor lists only the cookie names a
// rule can keep.
describe("ExpressionOptions partitioned cookies", () => {
  const youtube: Expression = {
    expression: "youtube.com",
    id: "yt",
    listType: ListType.WHITE,
    storeId: "default",
  };
  const lenovo: Expression = {
    expression: "lenovo.com",
    id: "lv",
    listType: ListType.WHITE,
    storeId: "default",
  };

  const cookie = (
    name: string,
    partitionTopLevelSite?: string
  ): browser.cookies.Cookie =>
    ({
      domain: ".youtube.com",
      hostOnly: false,
      httpOnly: false,
      name,
      path: "/",
      sameSite: "no_restriction",
      secure: true,
      session: false,
      storeId: "0",
      value: "v",
      ...(partitionTopLevelSite && {
        partitionKey: { topLevelSite: partitionTopLevelSite },
      }),
    }) as browser.cookies.Cookie;

  const renderWithRules = (expression: Expression, rules: Expression[]) => {
    const state: State = { ...initialState, lists: { default: rules } };
    return render(
      <Provider store={createStore(() => state)}>
        <ExpressionOptions
          expression={{ ...expression, cleanAllCookies: false }}
        />
      </Provider>
    );
  };

  beforeEach(() => {
    global.browser.i18n.getMessage.mockImplementation((key: string) => key);
    global.browser.cookies.getAll.mockResolvedValue([
      cookie("unpartitioned"),
      cookie("ownSite", "https://youtube.com"),
      cookie("underLenovo", "https://lenovo.com"),
    ]);
  });

  it("lists cookies unpartitioned or partitioned under their own site, and hides ones under a site no rule keeps", async () => {
    const { findByText, queryByText } = renderWithRules(youtube, [youtube]);
    await findByText("unpartitioned");
    await findByText("ownSite");
    expect(queryByText("underLenovo")).toBeNull();
  });

  it("lists cookies partitioned under a site another rule keeps", async () => {
    const { findByText } = renderWithRules(youtube, [youtube, lenovo]);
    await findByText("unpartitioned");
    await findByText("ownSite");
    await findByText("underLenovo");
  });

  it("still lists a name the rule already keeps", async () => {
    const { findByText } = renderWithRules(
      { ...youtube, cookieNames: ["underLenovo"] },
      [youtube]
    );
    await findByText("underLenovo");
  });

  it("filters the regex, file: and CIDR branches too", async () => {
    global.browser.cookies.getAll.mockResolvedValue([
      cookie("unpartitioned"),
      cookie("underLenovo", "https://lenovo.com"),
      {
        ...cookie("ipCookie"),
        domain: "192.168.1.5",
      },
      {
        ...cookie("ipUnderLenovo", "https://lenovo.com"),
        domain: "192.168.1.5",
      },
      {
        ...cookie("localFile"),
        domain: "",
        path: "/home/user/a",
      },
    ]);
    const regex = renderWithRules({ ...youtube, expression: "/youtube/" }, [
      { ...youtube, expression: "/youtube/" },
    ]);
    await regex.findByText("unpartitioned");
    expect(regex.queryByText("underLenovo")).toBeNull();
    regex.unmount();

    const cidr = renderWithRules({ ...youtube, expression: "192.168.0.0/16" }, [
      { ...youtube, expression: "192.168.0.0/16" },
    ]);
    await cidr.findByText("ipCookie");
    expect(cidr.queryByText("ipUnderLenovo")).toBeNull();
    cidr.unmount();

    const file = renderWithRules(
      { ...youtube, expression: "file:///home/user/" },
      [{ ...youtube, expression: "file:///home/user/" }]
    );
    await file.findByText("localFile");
  });
});

// "Keep third-party cookies stored under this site" (#692): ticked unless
// the rule sets firstPartyOnly; unticking saves firstPartyOnly: true, and
// ticking it again saves an explicit false.
describe("ExpressionOptions third-party cookies option", () => {
  const rule: Expression = {
    expression: "x.com",
    id: "x",
    listType: ListType.WHITE,
    storeId: "default",
  };

  const renderRule = (expression: Expression) => {
    const reducer = jest.fn<(state: State | undefined, action: any) => State>(
      () => initialState
    );
    const view = render(
      <Provider store={createStore(reducer)}>
        <ExpressionOptions expression={expression} />
      </Provider>
    );
    const box = () =>
      view.container.querySelector(
        `[id="${expression.id}-keepThirdPartyCookies"]`
      ) as HTMLInputElement | null;
    const dispatchedActions = () =>
      reducer.mock.calls.map(([, action]) => action);
    return { ...view, box, dispatchedActions };
  };

  beforeEach(() => {
    global.browser.i18n.getMessage.mockImplementation((key: string) => key);
    global.browser.cookies.getAll.mockResolvedValue([]);
  });

  it("is ticked for a rule without the field, with its hint", () => {
    const { box, getByText } = renderRule(rule);
    getByText("keepThirdPartyCookiesText");
    getByText("keepThirdPartyCookiesHint");
    expect(box()?.checked).toBe(true);
  });

  it("is ticked when the field is false and unticked when it is true", () => {
    const keeps = renderRule({ ...rule, firstPartyOnly: false });
    expect(keeps.box()?.checked).toBe(true);
    keeps.unmount();
    const drops = renderRule({ ...rule, firstPartyOnly: true });
    expect(drops.box()?.checked).toBe(false);
  });

  it("uses the until-restart wording on a Greylist rule", () => {
    const { getByText, queryByText } = renderRule({
      ...rule,
      listType: ListType.GREY,
    });
    getByText("keepThirdPartyCookiesGreyText");
    expect(queryByText("keepThirdPartyCookiesText")).toBeNull();
  });

  it("saves firstPartyOnly: true when unticked", () => {
    const { getByText, dispatchedActions } = renderRule(rule);
    fireEvent.click(getByText("keepThirdPartyCookiesText"));
    expect(dispatchedActions()).toContainEqual({
      payload: { ...rule, firstPartyOnly: true },
      type: ReduxConstants.UPDATE_EXPRESSION,
    });
  });

  it("saves an explicit false when ticked again", () => {
    const { getByText, dispatchedActions } = renderRule({
      ...rule,
      firstPartyOnly: true,
    });
    fireEvent.click(getByText("keepThirdPartyCookiesText"));
    expect(dispatchedActions()).toContainEqual({
      payload: { ...rule, firstPartyOnly: false },
      type: ReduxConstants.UPDATE_EXPRESSION,
    });
  });

  it("keeps the rule's other options when toggled", () => {
    const withOptions: Expression = {
      ...rule,
      cleanAllCookies: false,
      cleanSiteData: [SiteDataType.CACHE],
      cookieNames: ["sid"],
    };
    const { getByText, dispatchedActions } = renderRule(withOptions);
    fireEvent.click(getByText("keepThirdPartyCookiesText"));
    expect(dispatchedActions()).toContainEqual({
      payload: { ...withOptions, firstPartyOnly: true },
      type: ReduxConstants.UPDATE_EXPRESSION,
    });
  });

  it("is hidden for file: rules, which are no site's partition", () => {
    const { box, queryByText } = renderRule({
      ...rule,
      expression: "file:///home/user/",
    });
    expect(box()).toBeNull();
    expect(queryByText("keepThirdPartyCookiesText")).toBeNull();
  });

  it("does not hide the cookie list or the add field", () => {
    const { getByText, container } = renderRule({
      ...rule,
      cleanAllCookies: false,
      firstPartyOnly: true,
    });
    getByText("keepAllCookiesText");
    expect(container.querySelector('[id="x-addCookieName"]')).not.toBeNull();
  });
});

// The cookie list leaves out the names cleanup cannot keep (#511), and a
// cookie partitioned under a kept site whose rule turns the option off is
// one of them (#692).
describe("ExpressionOptions cookie list under a site that drops third-party cookies", () => {
  const youtube: Expression = {
    expression: "youtube.com",
    id: "yt",
    listType: ListType.WHITE,
    storeId: "default",
    cleanAllCookies: false,
  };
  const xFirstPartyOnly: Expression = {
    expression: "x.com",
    id: "xc",
    listType: ListType.WHITE,
    storeId: "default",
    firstPartyOnly: true,
  };

  const cookie = (
    name: string,
    partitionTopLevelSite?: string
  ): browser.cookies.Cookie =>
    ({
      domain: ".youtube.com",
      hostOnly: false,
      httpOnly: false,
      name,
      path: "/",
      sameSite: "no_restriction",
      secure: true,
      session: false,
      storeId: "0",
      value: "v",
      ...(partitionTopLevelSite && {
        partitionKey: { topLevelSite: partitionTopLevelSite },
      }),
    }) as browser.cookies.Cookie;

  beforeEach(() => {
    global.browser.i18n.getMessage.mockImplementation((key: string) => key);
    global.browser.cookies.getAll.mockResolvedValue([
      cookie("unpartitioned"),
      cookie("ownSite", "https://youtube.com"),
      cookie("underX", "https://x.com"),
    ]);
  });

  it("hides the cookie partitioned under that site and lists the rest", async () => {
    const state: State = {
      ...initialState,
      lists: { default: [youtube, xFirstPartyOnly] },
    };
    const { findByText, queryByText } = render(
      <Provider store={createStore(() => state)}>
        <ExpressionOptions expression={youtube} />
      </Provider>
    );
    await findByText("unpartitioned");
    await findByText("ownSite");
    expect(queryByText("underX")).toBeNull();
  });

  it("lists it while that site's rule keeps third-party cookies", async () => {
    const state: State = {
      ...initialState,
      lists: {
        default: [youtube, { ...xFirstPartyOnly, firstPartyOnly: false }],
      },
    };
    const { findByText } = render(
      <Provider store={createStore(() => state)}>
        <ExpressionOptions expression={youtube} />
      </Provider>
    );
    await findByText("underX");
  });
});
