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
import java.util.List;

import javax.inject.Inject;
import javax.inject.Named;
import javax.inject.Singleton;

import org.xwiki.bridge.event.ActionExecutedEvent;
import org.xwiki.component.annotation.Component;
import org.xwiki.observation.EventListener;
import org.xwiki.observation.event.Event;
import org.xwiki.userhistory.UserHistoryManager;

import com.xpn.xwiki.XWikiContext;
import com.xpn.xwiki.doc.XWikiDocument;
import com.xpn.xwiki.user.api.XWikiRightService;

/**
 * Records a visit each time a logged-in user views a page. Only the {@code view} action is recorded: edits, previews,
 * saves, deletes and REST calls are ignored.
 *
 * @version $Id$
 * @since 18.1.0
 */
@Component(roles = EventListener.class)
@Named("userhistory")
@Singleton
public class UserHistoryEventListener implements EventListener
{
    private static final String NAME = "userhistory";

    private static final String VIEW_ACTION = "view";

    @Inject
    private UserHistoryManager userHistoryManager;

    @Override
    public String getName()
    {
        return NAME;
    }

    @Override
    public List<Event> getEvents()
    {
        return Collections.singletonList(new ActionExecutedEvent());
    }

    @Override
    public void onEvent(Event event, Object source, Object data)
    {
        if (!(event instanceof ActionExecutedEvent) || !(source instanceof XWikiDocument)
            || !(data instanceof XWikiContext)) {
            return;
        }

        if (!VIEW_ACTION.equals(((ActionExecutedEvent) event).getActionName())) {
            return;
        }

        XWikiContext context = (XWikiContext) data;
        String user = context.getUser();
        if (user == null || user.endsWith(XWikiRightService.GUEST_USER_FULLNAME)) {
            return;
        }

        XWikiDocument document = (XWikiDocument) source;
        this.userHistoryManager.recordVisit(user, document.getFullName(), document.getTitle());
    }
}
