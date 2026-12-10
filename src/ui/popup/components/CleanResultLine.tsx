/**
 * Part of Auto-Delete Cookies for Privacy, a fork of Cookie AutoDelete.
 * Copyright (c) 2026 j127. Licensed under MIT (see LICENSE).
 */
import * as React from "react";
import {
  cleanResultText,
  offersSiteDelete,
  type CleanResult,
} from "@/ui/popup/clean-result";

interface OwnProps {
  /** The hostname the site card shows. */
  hostname: string;
  onDeleteSiteCookies: () => void;
  result: CleanResult | null;
}

/**
 * The line under the popup's buttons that says what the last clean action
 * deleted (#700). It stays until the popup closes or another clean action
 * replaces it. The live region is always rendered, empty at first, so
 * screen readers announce the text when it appears.
 */
const CleanResultLine: React.FunctionComponent<OwnProps> = ({
  hostname,
  onDeleteSiteCookies,
  result,
}) => (
  <div aria-live="polite" id="cleanResult" role="status">
    {result && (
      <div className="flex flex-col gap-2">
        <p
          className="text-center text-sm break-words text-base-content/80"
          id="cleanResultText"
        >
          {cleanResultText(result, hostname)}
        </p>
        {offersSiteDelete(result) && (
          <button
            className="btn btn-sm"
            id="cleanResultDeleteSite"
            onClick={onDeleteSiteCookies}
            title={browser.i18n.getMessage("deleteSiteCookiesTooltipText", [
              hostname,
            ])}
            type="button"
          >
            {browser.i18n.getMessage("deleteSiteCookiesText")}
          </button>
        )}
      </div>
    )}
  </div>
);

export default CleanResultLine;
