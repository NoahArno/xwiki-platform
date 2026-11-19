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

import javax.inject.Inject;
import javax.inject.Singleton;

import org.apache.commons.lang3.StringUtils;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.xwiki.component.annotation.Component;
import org.xwiki.userhistory.UserHistoryEntry;
import org.xwiki.userhistory.UserHistoryManager;
import org.xwiki.userhistory.UserHistoryStore;

/**
 * Default {@link UserHistoryManager}: validates the input and delegates to the {@link UserHistoryStore}. A failure to
 * record a visit is only logged, so that the history feature can never break the page rendering.
 *
 * @version $Id$
 * @since 18.1.0
 */
@Component(roles = UserHistoryManager.class)
@Singleton
public class DefaultUserHistoryManager implements UserHistoryManager
{
    private static final Logger LOGGER = LoggerFactory.getLogger(DefaultUserHistoryManager.class);

    private static final String GUEST = "XWiki.XWikiGuest";

    @Inject
    private UserHistoryStore store;

    @Override
    public void recordVisit(String userName, String documentName, String title)
    {
        if (isInvalidUser(userName) || StringUtils.isBlank(documentName)) {
            return;
        }

        UserHistoryEntry entry = new UserHistoryEntry();
        entry.setUserName(userName);
        entry.setDocumentName(documentName);
        entry.setTitle(StringUtils.isBlank(title) ? documentName : title);
        entry.setDate(new Date());

        try {
            this.store.save(entry, DEFAULT_MAX_ENTRIES);
        } catch (Exception e) {
            LOGGER.warn("Failed to record the visit of [{}] for user [{}]", documentName, userName, e);
        }
    }

    @Override
    public List<UserHistoryEntry> getRecentVisits(String userName)
    {
        return getRecentVisits(userName, DEFAULT_MAX_ENTRIES);
    }

    @Override
    public List<UserHistoryEntry> getRecentVisits(String userName, int limit)
    {
        if (isInvalidUser(userName)) {
            return Collections.emptyList();
        }

        int effectiveLimit = limit < 1 ? DEFAULT_MAX_ENTRIES : limit;

        try {
            return this.store.getRecent(userName, effectiveLimit);
        } catch (Exception e) {
            LOGGER.warn("Failed to read the visit history of user [{}]", userName, e);
            return Collections.emptyList();
        }
    }

    private boolean isInvalidUser(String userName)
    {
        return StringUtils.isBlank(userName) || userName.endsWith(GUEST);
    }
}
