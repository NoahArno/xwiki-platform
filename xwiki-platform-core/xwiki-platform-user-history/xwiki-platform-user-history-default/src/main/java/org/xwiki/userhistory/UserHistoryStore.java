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
package org.xwiki.userhistory;

import java.util.List;

/**
 * Reads and writes the page visits of the users.
 *
 * @version $Id$
 * @since 18.1.0
 */
public interface UserHistoryStore
{
    /**
     * Records a visit. When the page was already visited by that user, only the date is updated instead of adding a
     * new entry, and the entries beyond the limit are deleted.
     *
     * @param entry the visit to record
     * @param maxEntries the maximum number of entries to keep for that user
     */
    void save(UserHistoryEntry entry, int maxEntries);

    /**
     * @param userName the serialized reference of the user
     * @param limit the maximum number of entries to return
     * @return the most recently visited pages of that user, most recent first
     */
    List<UserHistoryEntry> getRecent(String userName, int limit);
}
