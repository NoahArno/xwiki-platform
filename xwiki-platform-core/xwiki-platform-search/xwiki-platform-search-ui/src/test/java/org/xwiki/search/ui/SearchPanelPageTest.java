/*
 * See the NOTICE file distributed with this work for additional
 * information regarding copyright ownership.
 *
 * This is free software; you can redistribute it and/or modify it
 * under the terms of the GNU Lesser General Public License as
 * published by the Free Software Foundation; either version 2.1 of
 * the License, or (at your option) any later version.
 *
 * This software is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU
 * Lesser General Public License for more details.
 *
 * You should have received a copy of the GNU Lesser General Public
 * License along with this software; if not, write to the Free
 * Software Foundation, Inc., 51 Franklin St, Fifth Floor, Boston, MA
 * 02110-1301 USA, or see the FSF site: http://www.fsf.org.
 */
package org.xwiki.search.ui;

import org.jsoup.nodes.Document;
import org.jsoup.nodes.Element;
import org.junit.jupiter.api.Test;
import org.xwiki.model.reference.DocumentReference;
import org.xwiki.rendering.RenderingScriptServiceComponentList;
import org.xwiki.rendering.internal.configuration.DefaultRenderingConfigurationComponentList;
import org.xwiki.test.annotation.ComponentList;
import org.xwiki.test.page.HTML50ComponentList;
import org.xwiki.test.page.PageTest;
import org.xwiki.test.page.TestNoScriptMacro;
import org.xwiki.test.page.XWikiSyntax21ComponentList;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Page test for {@code Main.SearchPanel}.
 *
 * @version $Id$
 */
@ComponentList({
    TestNoScriptMacro.class
})
@RenderingScriptServiceComponentList
@DefaultRenderingConfigurationComponentList
@HTML50ComponentList
@XWikiSyntax21ComponentList
class SearchPanelPageTest extends PageTest
{
    private static final DocumentReference SEARCH_PANEL = new DocumentReference("xwiki", "Main", "SearchPanel");

    @Test
    void renderSearchPanel() throws Exception
    {
        Document document = this.renderHTMLPage(SEARCH_PANEL);

        Element panel = document.selectFirst(".search-panel");
        assertNotNull(panel);
        assertTrue(panel.hasAttr("hidden"));
        assertEquals("dialog", panel.attr("role"));

        // The suggestion endpoint is used by the JavaScript to fill the pickers and the result preview.
        assertTrue(panel.attr("data-suggest-url").contains("Main/SearchPanelSuggest"));

        // Both filters must be rendered with a searchable picker.
        assertNotNull(panel.selectFirst("[data-filter-type='space'] .search-panel-picker-input"));
        assertNotNull(panel.selectFirst("[data-filter-type='creator'] .search-panel-picker-input"));

        // The main search input and the link to the full search page (the only way to leave the panel).
        assertNotNull(panel.selectFirst("#search-panel-input"));
        assertNotNull(panel.selectFirst(".search-panel-all"));
        assertNull(panel.selectFirst(".search-panel-submit"));

        // The close button.
        assertNotNull(panel.selectFirst(".search-panel-close"));

        // No untranslated key should leak in the UI (the page falls back to default labels).
        assertFalse(document.body().text().contains("searchpanel."));
    }
}
