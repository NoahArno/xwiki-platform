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

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.MockitoAnnotations;
import org.xwiki.bridge.event.ActionExecutedEvent;
import org.xwiki.userhistory.UserHistoryManager;

import com.xpn.xwiki.XWikiContext;
import com.xpn.xwiki.doc.XWikiDocument;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * Unit tests for {@link UserHistoryEventListener}.
 *
 * @version $Id$
 * @since 18.1.0
 */
class UserHistoryEventListenerTest
{
    private static final String USER = "xwiki:XWiki.Alice";

    @Mock
    private UserHistoryManager manager;

    @Mock
    private XWikiDocument document;

    @Mock
    private XWikiContext context;

    @InjectMocks
    private UserHistoryEventListener listener;

    @BeforeEach
    void setUp()
    {
        MockitoAnnotations.openMocks(this);
    }

    @Test
    void recordsPageViews()
    {
        when(this.context.getUser()).thenReturn(USER);
        when(this.document.getFullName()).thenReturn("Main.WebHome");
        when(this.document.getTitle()).thenReturn("Welcome");

        this.listener.onEvent(new ActionExecutedEvent("view"), this.document, this.context);

        verify(this.manager).recordVisit(USER, "Main.WebHome", "Welcome");
    }

    @Test
    void onlyListensToActionExecutedEvents()
    {
        assertEquals(1, this.listener.getEvents().size());
        assertEquals(ActionExecutedEvent.class, this.listener.getEvents().get(0).getClass());
    }

    @Test
    void ignoresNonViewActions()
    {
        for (String action : new String[] { "save", "edit", "delete", "preview", "get", "export" }) {
            this.listener.onEvent(new ActionExecutedEvent(action), this.document, this.context);
        }

        verifyNoInteractions(this.manager);
    }

    @Test
    void ignoresGuests()
    {
        when(this.context.getUser()).thenReturn("XWiki.XWikiGuest");

        this.listener.onEvent(new ActionExecutedEvent("view"), this.document, this.context);

        verifyNoInteractions(this.manager);
    }

    @Test
    void ignoresRequestsWithoutAUser()
    {
        when(this.context.getUser()).thenReturn(null);

        this.listener.onEvent(new ActionExecutedEvent("view"), this.document, this.context);

        verifyNoInteractions(this.manager);
    }

    @Test
    void ignoresUnsupportedSources()
    {
        this.listener.onEvent(new ActionExecutedEvent("view"), "not a document", this.context);
        this.listener.onEvent(new ActionExecutedEvent("view"), this.document, "not a context");

        verifyNoInteractions(this.manager);
    }
}
