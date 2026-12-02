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

import org.junit.jupiter.api.Test;
import org.xwiki.model.reference.DocumentReference;
import org.xwiki.rendering.RenderingScriptServiceComponentList;
import org.xwiki.rendering.internal.configuration.DefaultRenderingConfigurationComponentList;
import org.xwiki.test.annotation.ComponentList;
import org.xwiki.test.page.HTML50ComponentList;
import org.xwiki.test.page.PageTest;
import org.xwiki.test.page.TestNoScriptMacro;
import org.xwiki.test.page.XWikiSyntax21ComponentList;

import static org.junit.jupiter.api.Assertions.assertNotNull;

/**
 * Page test for {@code Main.SearchPanelSuggest}.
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
class SearchPanelSuggestPageTest extends PageTest
{
    private static final DocumentReference SEARCH_PANEL_SUGGEST =
        new DocumentReference("xwiki", "Main", "SearchPanelSuggest");

    @Test
    void restoreSpaceValue() throws Exception
    {
        this.request.put("type", "space");
        this.request.put("value", "1/Main.Marketing.");

        // The page writes the JSON directly to the response, so the rendered content is empty. This test mainly
        // checks that the Velocity code is valid and that the space value is processed without error.
        assertNotNull(renderPage(SEARCH_PANEL_SUGGEST));
    }
}
