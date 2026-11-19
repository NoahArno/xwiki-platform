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

import java.lang.reflect.Field;
import java.util.Collections;
import java.util.Date;
import java.util.List;

import javax.inject.Provider;

import org.hibernate.Session;
import org.hibernate.query.Query;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.RegisterExtension;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.MockitoAnnotations;
import org.xwiki.test.LogLevel;
import org.xwiki.test.junit5.LogCaptureExtension;
import org.xwiki.userhistory.UserHistoryEntry;

import com.xpn.xwiki.XWikiContext;
import com.xpn.xwiki.store.XWikiHibernateBaseStore.HibernateCallback;
import com.xpn.xwiki.store.XWikiHibernateStore;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.same;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Unit tests for {@link HibernateUserHistoryStore}.
 *
 * @version $Id$
 * @since 18.1.0
 */
class HibernateUserHistoryStoreTest
{
    private static final String USER = "xwiki:XWiki.Alice";

    private static final String DOCUMENT = "Main.WebHome";

    @Mock
    private XWikiHibernateStore hibernateStore;

    @Mock
    private Provider<XWikiContext> contextProvider;

    @Mock
    private XWikiContext context;

    @Mock
    private Session session;

    @Mock
    private Query<Long> lookupQuery;

    @Mock
    private Query<Long> keepQuery;

    @Mock
    private Query<UserHistoryEntry> entriesQuery;

    @Mock
    private Query<?> deleteQuery;

    @InjectMocks
    private HibernateUserHistoryStore store;

    @RegisterExtension
    private LogCaptureExtension logCapture = new LogCaptureExtension(LogLevel.WARN);

    @BeforeEach
    void setUp() throws Exception
    {
        MockitoAnnotations.openMocks(this);

        Field storeField = HibernateUserHistoryStore.class.getDeclaredField("hibernateStore");
        storeField.setAccessible(true);
        storeField.set(this.store, this.hibernateStore);
        Field contextField = HibernateUserHistoryStore.class.getDeclaredField("contextProvider");
        contextField.setAccessible(true);
        contextField.set(this.store, this.contextProvider);

        when(this.contextProvider.get()).thenReturn(this.context);
        when(this.hibernateStore.executeWrite(same(this.context), any())).thenAnswer(invocation -> {
            HibernateCallback<?> callback = invocation.getArgument(1);
            return callback.doInHibernate(this.session);
        });
        when(this.hibernateStore.executeRead(same(this.context), any())).thenAnswer(invocation -> {
            HibernateCallback<?> callback = invocation.getArgument(1);
            return callback.doInHibernate(this.session);
        });
        when(this.entriesQuery.setParameter(anyString(), any())).thenReturn(this.entriesQuery);
        when(this.entriesQuery.setMaxResults(anyInt())).thenReturn(this.entriesQuery);
        when(this.lookupQuery.setParameter(anyString(), any())).thenReturn(this.lookupQuery);
        when(this.lookupQuery.setMaxResults(anyInt())).thenReturn(this.lookupQuery);
        when(this.keepQuery.setParameter(anyString(), any())).thenReturn(this.keepQuery);
        when(this.keepQuery.setMaxResults(anyInt())).thenReturn(this.keepQuery);
        when(this.deleteQuery.setParameter(anyString(), any())).thenReturn((Query) this.deleteQuery);
        when(this.deleteQuery.setParameterList(anyString(), any(List.class))).thenReturn((Query) this.deleteQuery);
        when(this.deleteQuery.executeUpdate()).thenReturn(0);
    }

    @Test
    void saveInsertsNewVisits() throws Exception
    {
        UserHistoryEntry entry = newEntry();
        when(this.session.createQuery(anyString(), eq(Long.class))).thenReturn(this.lookupQuery)
            .thenReturn(this.keepQuery);
        when(this.lookupQuery.list()).thenReturn(Collections.emptyList());
        when(this.keepQuery.list()).thenReturn(List.of(1L));
        when(this.session.createQuery(anyString())).thenReturn((Query) this.deleteQuery);

        this.store.save(entry, 20);

        verify(this.session).save(entry);
        verify(this.session, never()).update(any());
    }

    @Test
    void saveUpdatesTheDateOfAnAlreadyVisitedPage() throws Exception
    {
        UserHistoryEntry entry = newEntry();
        UserHistoryEntry existing = newEntry();
        existing.setTitle("Old title");
        existing.setDate(new Date(0));

        when(this.session.createQuery(anyString(), eq(Long.class))).thenReturn(this.lookupQuery)
            .thenReturn(this.keepQuery);
        when(this.lookupQuery.list()).thenReturn(List.of(7L));
        when(this.session.get(UserHistoryEntry.class, 7L)).thenReturn(existing);
        when(this.keepQuery.list()).thenReturn(List.of(7L));
        when(this.session.createQuery(anyString())).thenReturn((Query) this.deleteQuery);

        this.store.save(entry, 20);

        assertEquals("Welcome", existing.getTitle());
        assertEquals(entry.getDate(), existing.getDate());
        verify(this.session).update(existing);
        verify(this.session, never()).save(any());
    }

    @Test
    void saveDeletesTheEntriesBeyondTheLimit() throws Exception
    {
        UserHistoryEntry entry = newEntry();
        when(this.session.createQuery(anyString(), eq(Long.class))).thenReturn(this.lookupQuery)
            .thenReturn(this.keepQuery);
        when(this.lookupQuery.list()).thenReturn(Collections.emptyList());
        when(this.keepQuery.list()).thenReturn(List.of(3L, 4L));
        when(this.session.createQuery(anyString())).thenReturn((Query) this.deleteQuery);

        this.store.save(entry, 2);

        verify(this.deleteQuery).setParameterList("ids", List.of(3L, 4L));
        verify(this.deleteQuery).executeUpdate();
    }

    @Test
    void saveDoesNotDeleteAnythingWhenTheUserHasNotReachedTheLimit() throws Exception
    {
        UserHistoryEntry entry = newEntry();
        when(this.session.createQuery(anyString(), eq(Long.class))).thenReturn(this.lookupQuery)
            .thenReturn(this.keepQuery);
        when(this.lookupQuery.list()).thenReturn(Collections.emptyList());
        when(this.keepQuery.list()).thenReturn(List.of(1L));
        when(this.session.createQuery(anyString())).thenReturn((Query) this.deleteQuery);

        this.store.save(entry, 20);

        verify(this.deleteQuery, never()).executeUpdate();
    }

    @Test
    void getRecentReturnsTheVisitsOfTheUser() throws Exception
    {
        UserHistoryEntry entry = newEntry();
        when(this.session.createQuery(anyString(), eq(UserHistoryEntry.class))).thenReturn(this.entriesQuery);
        when(this.entriesQuery.list()).thenReturn(List.of(entry));

        List<UserHistoryEntry> result = this.store.getRecent(USER, 10);

        assertEquals(List.of(entry), result);
        verify(this.entriesQuery).setParameter("userName", USER);
        verify(this.entriesQuery).setMaxResults(10);
    }

    @Test
    void getRecentReturnsAnEmptyListWhenTheDatabaseIsNotAvailable() throws Exception
    {
        when(this.hibernateStore.executeRead(same(this.context), any()))
            .thenThrow(new com.xpn.xwiki.XWikiException(0, 0, "database is down"));

        assertTrue(this.store.getRecent(USER, 10).isEmpty());
        assertEquals("Failed to read the visit history of user [xwiki:XWiki.Alice]", this.logCapture.getMessage(0));
    }

    private UserHistoryEntry newEntry()
    {
        UserHistoryEntry entry = new UserHistoryEntry();
        entry.setUserName(USER);
        entry.setDocumentName(DOCUMENT);
        entry.setTitle("Welcome");
        entry.setDate(new Date());
        return entry;
    }
}
