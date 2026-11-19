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

import javax.inject.Inject;
import javax.inject.Named;
import javax.inject.Provider;
import javax.inject.Singleton;

import org.xwiki.component.annotation.Component;
import org.xwiki.script.service.ScriptService;
import org.xwiki.userhistory.UserHistoryEntry;
import org.xwiki.userhistory.UserHistoryManager;

import com.xpn.xwiki.XWikiContext;

/**
 * Exposes the visit history of the current user to Velocity, for the "my recent" right panel.
 *
 * @version $Id$
 * @since 18.1.0
 */
@Component(roles = ScriptService.class)
@Named("userhistory")
@Singleton
public class UserHistoryScriptService implements ScriptService
{
    @Inject
    private Provider<XWikiContext> contextProvider;

    @Inject
    private UserHistoryManager userHistoryManager;

    /**
     * @return the last {@value UserHistoryManager#DEFAULT_MAX_ENTRIES} pages visited by the current user
     */
    public List<UserHistoryEntry> getRecentVisits()
    {
        return getRecentVisits(UserHistoryManager.DEFAULT_MAX_ENTRIES);
    }

    /**
     * @param limit the maximum number of entries to return
     * @return the last visited pages of the current user, most recent first
     */
    public List<UserHistoryEntry> getRecentVisits(int limit)
    {
        XWikiContext context = this.contextProvider.get();
        if (context == null) {
            return Collections.emptyList();
        }

        return this.userHistoryManager.getRecentVisits(context.getUser(), limit);
    }
}
