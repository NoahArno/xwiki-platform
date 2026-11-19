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
package org.xwiki.userhistory.script;

import java.util.Collections;
import java.util.List;

import javax.inject.Provider;

import org.junit.jupiter.api.Test;
import org.xwiki.test.junit5.mockito.ComponentTest;
import org.xwiki.test.junit5.mockito.InjectMockComponents;
import org.xwiki.test.junit5.mockito.MockComponent;
import org.xwiki.userhistory.UserHistoryEntry;
import org.xwiki.userhistory.UserHistoryManager;

import com.xpn.xwiki.XWikiContext;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * Unit tests for {@link UserHistoryScriptService}.
 *
 * @version $Id$
 * @since 18.1.0
 */
@ComponentTest
class UserHistoryScriptServiceTest
{
    private static final String USER = "xwiki:XWiki.Alice";

    @InjectMockComponents
    private UserHistoryScriptService scriptService;

    @MockComponent
    private UserHistoryManager manager;

    @MockComponent
    private Provider<XWikiContext> contextProvider;

    @Test
    void getRecentVisitsReturnsTheVisitsOfTheCurrentUser() throws Exception
    {
        XWikiContext context = mock(XWikiContext.class);
        when(context.getUser()).thenReturn(USER);
        when(this.contextProvider.get()).thenReturn(context);
        List<UserHistoryEntry> entries = Collections.singletonList(new UserHistoryEntry());
        when(this.manager.getRecentVisits(USER, 10)).thenReturn(entries);

        assertSame(entries, this.scriptService.getRecentVisits(10));
    }

    @Test
    void getRecentVisitsUsesTwentyAsTheDefaultLimit() throws Exception
    {
        XWikiContext context = mock(XWikiContext.class);
        when(context.getUser()).thenReturn(USER);
        when(this.contextProvider.get()).thenReturn(context);
        when(this.manager.getRecentVisits(USER, 20)).thenReturn(Collections.emptyList());

        this.scriptService.getRecentVisits();

        verify(this.manager).getRecentVisits(USER, 20);
    }

    @Test
    void getRecentVisitsReturnsAnEmptyListWithoutAContext() throws Exception
    {
        when(this.contextProvider.get()).thenReturn(null);

        assertTrue(this.scriptService.getRecentVisits(10).isEmpty());
        verifyNoInteractions(this.manager);
    }
}
