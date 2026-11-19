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
package org.xwiki.userhistory.internal;

import java.util.Collections;
import java.util.Date;
import java.util.List;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.RegisterExtension;
import org.mockito.ArgumentCaptor;
import org.xwiki.test.LogLevel;
import org.xwiki.test.junit5.LogCaptureExtension;
import org.xwiki.test.junit5.mockito.ComponentTest;
import org.xwiki.test.junit5.mockito.InjectMockComponents;
import org.xwiki.test.junit5.mockito.MockComponent;
import org.xwiki.userhistory.UserHistoryEntry;
import org.xwiki.userhistory.UserHistoryStore;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * Unit tests for {@link DefaultUserHistoryManager}.
 *
 * @version $Id$
 * @since 18.1.0
 */
@ComponentTest
class DefaultUserHistoryManagerTest
{
    private static final String USER = "xwiki:XWiki.Alice";

    private static final String DOCUMENT = "Main.WebHome";

    @InjectMockComponents
    private DefaultUserHistoryManager manager;

    @MockComponent
    private UserHistoryStore store;

    @RegisterExtension
    private LogCaptureExtension logCapture = new LogCaptureExtension(LogLevel.WARN);

    @Test
    void recordVisitStoresTheVisit() throws Exception
    {
        Date before = new Date();

        this.manager.recordVisit(USER, DOCUMENT, "Welcome");

        ArgumentCaptor<UserHistoryEntry> captor = ArgumentCaptor.forClass(UserHistoryEntry.class);
        verify(this.store).save(captor.capture(), eq(20));

        UserHistoryEntry entry = captor.getValue();
        assertEquals(USER, entry.getUserName());
        assertEquals(DOCUMENT, entry.getDocumentName());
        assertEquals("Welcome", entry.getTitle());
        assertNotNull(entry.getDate());
        assertFalse(entry.getDate().before(before));
    }

    @Test
    void recordVisitUsesTheDocumentNameWhenTheTitleIsEmpty() throws Exception
    {
        this.manager.recordVisit(USER, DOCUMENT, "");

        assertEquals(DOCUMENT, captureSavedEntry().getTitle());
    }

    @Test
    void recordVisitUsesTheDocumentNameWhenTheTitleIsNull() throws Exception
    {
        this.manager.recordVisit(USER, DOCUMENT, null);

        assertEquals(DOCUMENT, captureSavedEntry().getTitle());
    }

    @Test
    void recordVisitIgnoresGuests() throws Exception
    {
        this.manager.recordVisit("XWiki.XWikiGuest", DOCUMENT, "Welcome");
        this.manager.recordVisit("subwiki:XWiki.XWikiGuest", DOCUMENT, "Welcome");

        verifyNoInteractions(this.store);
    }

    @Test
    void recordVisitIgnoresBlankUserNames() throws Exception
    {
        this.manager.recordVisit("  ", DOCUMENT, "Welcome");
        this.manager.recordVisit(null, DOCUMENT, "Welcome");

        verifyNoInteractions(this.store);
    }

    @Test
    void recordVisitIgnoresBlankDocumentNames() throws Exception
    {
        this.manager.recordVisit(USER, "  ", "Welcome");

        verifyNoInteractions(this.store);
    }

    @Test
    void recordVisitKeepsTwentyEntriesPerUser() throws Exception
    {
        this.manager.recordVisit(USER, DOCUMENT, "Welcome");

        ArgumentCaptor<Integer> maxEntries = ArgumentCaptor.forClass(Integer.class);
        verify(this.store).save(any(UserHistoryEntry.class), maxEntries.capture());
        assertEquals(20, maxEntries.getValue().intValue());
    }

    @Test
    void getRecentVisitsUsesTwentyAsTheDefaultLimit() throws Exception
    {
        List<UserHistoryEntry> entries = Collections.singletonList(new UserHistoryEntry());
        when(this.store.getRecent(USER, 20)).thenReturn(entries);

        assertSame(entries, this.manager.getRecentVisits(USER));
    }

    @Test
    void getRecentVisitsForwardsTheLimit() throws Exception
    {
        List<UserHistoryEntry> entries = Collections.singletonList(new UserHistoryEntry());
        when(this.store.getRecent(USER, 5)).thenReturn(entries);

        assertSame(entries, this.manager.getRecentVisits(USER, 5));
    }

    @Test
    void getRecentVisitsFallsBackToTheDefaultLimitWhenTheLimitIsNotPositive() throws Exception
    {
        when(this.store.getRecent(any(), anyInt())).thenReturn(Collections.emptyList());

        this.manager.getRecentVisits(USER, 0);
        this.manager.getRecentVisits(USER, -3);

        verify(this.store, times(2)).getRecent(USER, 20);
    }

    @Test
    void getRecentVisitsReturnsAnEmptyListForGuests() throws Exception
    {
        assertTrue(this.manager.getRecentVisits("XWiki.XWikiGuest", 10).isEmpty());
        assertTrue(this.manager.getRecentVisits(null, 10).isEmpty());
        verifyNoInteractions(this.store);
    }

    @Test
    void recordVisitDoesNotFailThePageRenderingWhenTheStoreFails() throws Exception
    {
        doThrow(new RuntimeException("database is down")).when(this.store).save(any(UserHistoryEntry.class), anyInt());

        this.manager.recordVisit(USER, DOCUMENT, "Welcome");

        assertEquals("Failed to record the visit of [Main.WebHome] for user [xwiki:XWiki.Alice]",
            this.logCapture.getMessage(0));
    }

    private UserHistoryEntry captureSavedEntry() throws Exception
    {
        ArgumentCaptor<UserHistoryEntry> captor = ArgumentCaptor.forClass(UserHistoryEntry.class);
        verify(this.store).save(captor.capture(), anyInt());
        return captor.getValue();
    }
}
