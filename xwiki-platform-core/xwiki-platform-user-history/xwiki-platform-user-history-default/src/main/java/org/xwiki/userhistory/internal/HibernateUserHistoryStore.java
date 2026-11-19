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
import javax.inject.Provider;
import javax.inject.Singleton;

import org.hibernate.Session;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.xwiki.component.annotation.Component;
import org.xwiki.userhistory.UserHistoryEntry;
import org.xwiki.userhistory.UserHistoryStore;

import com.xpn.xwiki.XWikiContext;
import com.xpn.xwiki.store.XWikiHibernateBaseStore;
import com.xpn.xwiki.store.XWikiStoreInterface;

/**
 * Stores the page visits in the {@code userhistory} Hibernate table.
 * <p>
 * This is a plain table rather than a wiki page on purpose: a per-user page would create a new document revision (and
 * a Solr indexing job) on every single page view, while this table costs one small upsert.
 *
 * @version $Id$
 * @since 18.1.0
 */
@Component(roles = UserHistoryStore.class)
@Singleton
public class HibernateUserHistoryStore implements UserHistoryStore
{
    private static final Logger LOGGER = LoggerFactory.getLogger(HibernateUserHistoryStore.class);

    private static final String PARAM_USER = "userName";

    private static final String PARAM_DOCUMENT = "documentName";

    private static final String PARAM_IDS = "ids";

    private static final String SELECT_IDS = "select id from UserHistoryEntry where userName = :" + PARAM_USER;

    private static final String FIND_ENTRY = SELECT_IDS + " and documentName = :" + PARAM_DOCUMENT;

    private static final String ORDER_BY_DATE = " order by date desc, id desc";

    private static final String KEEP_IDS = SELECT_IDS + ORDER_BY_DATE;

    private static final String DELETE_OLD = "delete from UserHistoryEntry where userName = :" + PARAM_USER
        + " and id not in (:" + PARAM_IDS + ")";

    private static final String RECENT = "from UserHistoryEntry where userName = :" + PARAM_USER + ORDER_BY_DATE;

    @Inject
    private Provider<XWikiContext> contextProvider;

    @Inject
    @Named("hibernate")
    private XWikiStoreInterface hibernateStore;

    @Override
    public void save(UserHistoryEntry entry, int maxEntries)
    {
        XWikiHibernateBaseStore store = (XWikiHibernateBaseStore) this.hibernateStore;
        XWikiContext context = this.contextProvider.get();

        try {
            store.executeWrite(context, session -> {
                upsert(session, entry);
                prune(session, entry.getUserName(), maxEntries);
                return null;
            });
        } catch (Exception e) {
            LOGGER.warn("Failed to save the visit of [{}] for user [{}]", entry.getDocumentName(),
                entry.getUserName(), e);
        }
    }

    @Override
    public List<UserHistoryEntry> getRecent(String userName, int limit)
    {
        XWikiHibernateBaseStore store = (XWikiHibernateBaseStore) this.hibernateStore;
        XWikiContext context = this.contextProvider.get();

        try {
            return store.executeRead(context, session -> session.createQuery(RECENT, UserHistoryEntry.class)
                .setParameter(PARAM_USER, userName)
                .setMaxResults(limit)
                .list());
        } catch (Exception e) {
            LOGGER.warn("Failed to read the visit history of user [{}]", userName, e);
            return Collections.emptyList();
        }
    }

    private void upsert(Session session, UserHistoryEntry entry)
    {
        List<Long> ids = session.createQuery(FIND_ENTRY, Long.class)
            .setParameter(PARAM_USER, entry.getUserName())
            .setParameter(PARAM_DOCUMENT, entry.getDocumentName())
            .setMaxResults(1)
            .list();

        if (ids.isEmpty()) {
            session.save(entry);
            return;
        }

        UserHistoryEntry existing = session.get(UserHistoryEntry.class, ids.get(0));
        if (existing == null) {
            session.save(entry);
            return;
        }

        existing.setTitle(entry.getTitle());
        existing.setDate(entry.getDate());
        session.update(existing);
    }

    private void prune(Session session, String userName, int maxEntries)
    {
        List<Long> keptIds = session.createQuery(KEEP_IDS, Long.class)
            .setParameter(PARAM_USER, userName)
            .setMaxResults(maxEntries)
            .list();

        if (keptIds.size() < maxEntries) {
            return;
        }

        session.createQuery(DELETE_OLD)
            .setParameter(PARAM_USER, userName)
            .setParameterList(PARAM_IDS, keptIds)
            .executeUpdate();
    }
}
