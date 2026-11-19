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
 * Records and reads the page visits of the users. Only the last {@value #DEFAULT_MAX_ENTRIES} visited pages are kept
 * for each user: visiting a 21st page drops the oldest one.
 *
 * @version $Id$
 * @since 18.1.0
 */
public interface UserHistoryManager
{
    /**
     * The number of pages kept per user.
     */
    int DEFAULT_MAX_ENTRIES = 20;

    /**
     * Records that a user visited a page. Guests, blank user names and blank document names are ignored, and a failure
     * to record the visit never fails the page rendering.
     *
     * @param userName the serialized reference of the user
     * @param documentName the full name of the visited page
     * @param title the title of the page at the time it is visited
     */
    void recordVisit(String userName, String documentName, String title);

    /**
     * @param userName the serialized reference of the user
     * @return the most recently visited pages of that user, most recent first
     */
    List<UserHistoryEntry> getRecentVisits(String userName);

    /**
     * @param userName the serialized reference of the user
     * @param limit the maximum number of entries to return, or a value less than 1 to use the default limit
     * @return the most recently visited pages of that user, most recent first
     */
    List<UserHistoryEntry> getRecentVisits(String userName, int limit);
}
