/**
 * Copyright (c) 2017-2022 Kenny Do and CAD Team (https://github.com/Cookie-AutoDelete/Cookie-AutoDelete/graphs/contributors)
 * Licensed under MIT (https://github.com/Cookie-AutoDelete/Cookie-AutoDelete/blob/3.X.X-Branch/LICENSE)
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

import { ListType } from "@/typings/enums";
import { combineReducers, Reducer } from "redux";
import { ReduxAction, ReduxConstants } from "@/typings/redux-constants";
import { uid } from "@/services/libs";
import { initialState } from "./state";

// Tests if the expression already exists in the list
const hasExpression = (
  list: ReadonlyArray<Expression>,
  action: { payload: Expression }
) => list.some((expObj) => expObj.expression === action.payload.expression);

// Creates a new Expression object to be stored in the list.
// An update passes the rule's current id so the rule keeps it: the settings
// page remembers expanded rows by id, and a new id on every option toggle
// collapsed the row (#697). New and imported rules get a fresh uid().
const newExpressionObject = (
  state: Expression | Record<string, unknown>,
  action: { payload: Expression },
  id: string = uid()
) => ({
  ...action.payload,
  cookieNames: !action.payload.cookieNames ? [] : action.payload.cookieNames,
  cleanSiteData: !action.payload.cleanSiteData
    ? []
    : action.payload.cleanSiteData,
  id,
  listType: !action.payload.listType ? ListType.WHITE : action.payload.listType,
});

// Sorting algorithm for the expression list.
// Order is WHITE -> GREY -> Alphanumeric
const sortExpressionAlgorithm = (a: Expression, b: Expression) => {
  if (a.listType === ListType.WHITE && b.listType === ListType.GREY) {
    return -1;
  }
  if (b.listType === ListType.WHITE && a.listType === ListType.GREY) {
    return 1;
  }
  return a.expression.localeCompare(b.expression);
};

export const expression = (
  state: Expression = {
    cookieNames: [],
    expression: "",
    id: "1",
    listType: ListType.WHITE,
    storeId: "default",
  },
  action: ReduxAction
): Expression => {
  switch (action.type) {
    case ReduxConstants.UPDATE_EXPRESSION: {
      if (state.id === action.payload.id) {
        return newExpressionObject(state, action, state.id ?? uid());
      }
      return state;
    }
    default:
      return state;
  }
};

export const expressions = (
  state: ReadonlyArray<Expression> = [],
  action: ReduxAction
): ReadonlyArray<Expression> => {
  switch (action.type) {
    case ReduxConstants.ADD_EXPRESSION: {
      if (hasExpression(state, action)) {
        return state;
      }
      return [...state, newExpressionObject({}, action)].sort(
        sortExpressionAlgorithm
      );
    }

    case ReduxConstants.UPDATE_EXPRESSION:
      return state
        .map((e) => expression(e, action))
        .sort(sortExpressionAlgorithm);

    case ReduxConstants.REMOVE_EXPRESSION:
      return state.filter((expObj) => expObj.id !== action.payload.id);

    case ReduxConstants.RESET_ALL:
      return [];

    default:
      return state;
  }
};

export const lists = (
  state: StoreIdToExpressionList = {},
  action: ReduxAction
): StoreIdToExpressionList => {
  switch (action.type) {
    case ReduxConstants.ADD_EXPRESSION:
    case ReduxConstants.REMOVE_EXPRESSION:
    case ReduxConstants.UPDATE_EXPRESSION: {
      const newListObject = { ...state };
      newListObject[action.payload.storeId] = expressions(
        state[action.payload.storeId],
        action
      );
      if (newListObject[action.payload.storeId].length === 0) {
        delete newListObject[action.payload.storeId];
      }
      return newListObject;
    }
    case ReduxConstants.ADD_EXPRESSIONS:
      // A batch folds through the single-rule case above, so dedupe, id
      // generation and ordering live in one place (#437).
      return action.payload.reduce(
        (folded, payload) =>
          lists(folded, { payload, type: ReduxConstants.ADD_EXPRESSION }),
        state
      );
    case ReduxConstants.REMOVE_LIST: {
      const newListObject = { ...state };
      delete newListObject[action.payload.toString()];
      return newListObject;
    }
    case ReduxConstants.APPLY_SYNCED_DATA: {
      // Each named list is replaced wholesale (#587), with the same ids,
      // dedupe (first rule per expression wins) and ordering as the add
      // path, but sorted once: a long synced list must not re-sort after
      // every rule. Built from scratch rather than removed first, so no
      // reader ever sees the list empty in between.
      const newListObject = { ...state };
      for (const [key, rules] of Object.entries(action.payload.lists)) {
        const seen = new Set<string>();
        const rebuilt = rules
          .filter((rule) => {
            if (seen.has(rule.expression)) return false;
            seen.add(rule.expression);
            return true;
          })
          .map((rule) =>
            newExpressionObject({}, { payload: { ...rule, storeId: key } })
          )
          .sort(sortExpressionAlgorithm);
        if (rebuilt.length === 0) {
          delete newListObject[key];
        } else {
          newListObject[key] = rebuilt;
        }
      }
      return newListObject;
    }

    case ReduxConstants.CLEAR_EXPRESSIONS:
    case ReduxConstants.RESET_ALL:
      return {};

    default:
      return state;
  }
};

export const settings = (
  state = initialState.settings,
  action: ReduxAction
): MapToSettingObject => {
  switch (action.type) {
    case ReduxConstants.UPDATE_SETTING: {
      const newObject = {
        ...state,
      };
      newObject[action.payload.name] = {
        ...action.payload,
      };
      return newObject;
    }

    case ReduxConstants.APPLY_SYNCED_DATA: {
      // Only the value travels; a setting's other fields stay as they are.
      const newObject = { ...state };
      for (const { name, value } of action.payload.settings) {
        newObject[name] = { ...(state[name] ?? { name }), value };
      }
      return newObject;
    }

    case ReduxConstants.RESET_ALL:
    case ReduxConstants.RESET_SETTINGS:
      return initialState.settings;

    default:
      return state;
  }
};

export const cookieDeletedCounterTotal = (
  state = 0,
  action: ReduxAction
): number => {
  switch (action.type) {
    case ReduxConstants.INCREMENT_COOKIE_DELETED_COUNTER:
      return state + (action.payload === undefined ? 1 : action.payload);
    case ReduxConstants.RESET_ALL:
    case ReduxConstants.RESET_COOKIE_DELETED_COUNTER:
      return 0;
    default:
      return state;
  }
};

export const cookieDeletedCounterSession = (
  state = 0,
  action: ReduxAction
): number => {
  switch (action.type) {
    case ReduxConstants.INCREMENT_COOKIE_DELETED_COUNTER: {
      const incrementBy = action.payload === undefined ? 1 : action.payload;
      return state + incrementBy;
    }

    case ReduxConstants.RESET_ALL:
    case ReduxConstants.ON_STARTUP:
    case ReduxConstants.RESET_COOKIE_DELETED_COUNTER:
      return 0;
    default:
      return state;
  }
};

export const activityLog = (
  state: ReadonlyArray<ActivityLog> = [],
  action: ReduxAction
): ReadonlyArray<ActivityLog> => {
  switch (action.type) {
    case ReduxConstants.ADD_ACTIVITY_LOG: {
      if (
        Object.keys(action.payload.storeIds).length > 0 ||
        action.payload.siteDataCleaned
      ) {
        return [action.payload, ...state].slice(0, 10);
      }
      return state;
    }
    case ReduxConstants.REMOVE_ACTIVITY_LOG: {
      return state.filter((log) => log.dateTime !== action.payload.dateTime);
    }

    case ReduxConstants.RESET_ALL:
    case ReduxConstants.CLEAR_ACTIVITY_LOG:
      return [];
    default:
      return state;
  }
};

export const cache = (
  state: CacheMap = {},
  action: ReduxAction
): Record<string, any> => {
  switch (action.type) {
    case ReduxConstants.ADD_CACHE: {
      const newCacheObject = {
        ...state,
      };
      newCacheObject[`${action.payload.key}`] = action.payload.value;
      return newCacheObject;
    }

    case ReduxConstants.RESET_ALL:
      return {};

    default:
      return state;
  }
};

// redux 5's combineReducers takes a single type argument (the reducers map),
// so the combined shape is asserted instead.
export default combineReducers({
  activityLog,
  cache,
  cookieDeletedCounterSession,
  cookieDeletedCounterTotal,
  lists,
  settings,
}) as unknown as Reducer<State, ReduxAction>;
