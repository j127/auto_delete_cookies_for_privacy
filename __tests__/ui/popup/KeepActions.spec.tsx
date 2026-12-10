/**
 * @jest-environment jsdom
 */
import * as React from "react";
import { fireEvent, render } from "@testing-library/react";
import { Provider } from "react-redux";
import { createStore } from "redux";
import { initialState } from "@/redux/state";
import { ListType } from "@/typings/enums";
import KeepActions from "@/ui/popup/components/KeepActions";

const matchedExpression: Expression = {
  expression: "*.example.com",
  id: "exp-1",
  listType: ListType.WHITE,
  storeId: "default",
};

describe("KeepActions", () => {
  const renderActions = (
    matched?: Expression,
    keepStaysSaved?: boolean,
    children?: React.ReactNode
  ) => {
    const store = createStore(() => initialState);
    const dispatchSpy = jest.spyOn(store, "dispatch");
    const onCleanNow = vi.fn();
    const utils = render(
      <Provider store={store}>
        <KeepActions
          domain="example.com"
          keepExpression="*.example.com"
          keepStaysSaved={keepStaysSaved}
          matched={matched}
          onCleanNow={onCleanNow}
          storeId="default"
        >
          {children}
        </KeepActions>
      </Provider>
    );
    return { ...utils, dispatchSpy, onCleanNow };
  };

  beforeEach(() => {
    global.browser.i18n.getMessage.mockImplementation(
      (key: string, subs?: string[]) =>
        subs && subs.length ? `${key}[${subs.join("|")}]` : key
    );
  });

  it("whitelists the keep expression from the primary action", () => {
    const { dispatchSpy, getByText } = renderActions();
    expect(getByText("keepCookiesCaptionText[example.com]")).toBeTruthy();
    fireEvent.click(getByText("keepCookiesButtonText"));
    expect(dispatchSpy).toHaveBeenCalledWith({
      payload: {
        expression: "*.example.com",
        listType: ListType.WHITE,
        storeId: "default",
      },
      type: "ADD_EXPRESSION",
    });
  });

  it("greylists the keep expression from the session action", () => {
    const { dispatchSpy, getByText } = renderActions();
    fireEvent.click(getByText("keepUntilCloseButtonText"));
    expect(dispatchSpy).toHaveBeenCalledWith({
      payload: {
        expression: "*.example.com",
        listType: ListType.GREY,
        storeId: "default",
      },
      type: "ADD_EXPRESSION",
    });
  });

  it("runs Clean now through the popup and flashes the block (#700)", () => {
    const { dispatchSpy, getByText, onCleanNow } = renderActions();
    fireEvent.click(getByText("cleanNowText"));
    expect(onCleanNow).toHaveBeenCalledTimes(1);
    // The popup asks the background itself, to get the result line.
    expect(dispatchSpy).not.toHaveBeenCalled();
    const block = document.getElementById("popupActions") as HTMLElement;
    expect(block.classList.contains("successAnimated")).toBe(true);
  });

  it("names open tabs, this one included, in the Clean now tooltip (#700)", () => {
    const { getByText } = renderActions();
    expect(getByText("cleanNowText").getAttribute("title")).toBe(
      "cleanNowTooltipText"
    );
  });

  it("shows the result line under the buttons (#700)", () => {
    renderActions(undefined, false, <p id="resultLine">line</p>);
    const block = document.getElementById("popupActions") as HTMLElement;
    expect(block.lastElementChild?.id).toBe("resultLine");
  });

  it("swaps the keep actions for a remove action when a rule matches", () => {
    const { dispatchSpy, getByText, queryByText } =
      renderActions(matchedExpression);
    expect(queryByText("keepCookiesButtonText")).toBeNull();
    expect(queryByText("keepUntilCloseButtonText")).toBeNull();
    fireEvent.click(getByText("stopKeepingButtonText"));
    expect(dispatchSpy).toHaveBeenCalledWith({
      payload: matchedExpression,
      type: "REMOVE_EXPRESSION",
    });
  });

  it("says a keep rule stays saved only when asked to (#468)", () => {
    const note = () => document.getElementById("keepStaysSavedNote");
    const first = renderActions();
    expect(note()).toBeNull();
    first.unmount();
    renderActions(undefined, true);
    expect(note()?.textContent).toBe("keepRuleStaysSavedText");
  });

  it("keeps the stays-saved note next to a matched rule's remove action", () => {
    renderActions(matchedExpression, true);
    expect(document.getElementById("keepStaysSavedNote")?.textContent).toBe(
      "keepRuleStaysSavedText"
    );
  });
});
