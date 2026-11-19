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

import java.util.Date;

/**
 * One visited page of a user.
 *
 * @version $Id$
 * @since 18.1.0
 */
public class UserHistoryEntry
{
    private long id;

    private String userName;

    private String documentName;

    private String title;

    private Date date;

    /**
     * @return the technical identifier
     */
    public long getId()
    {
        return this.id;
    }

    /**
     * @param id the technical identifier
     */
    public void setId(long id)
    {
        this.id = id;
    }

    /**
     * @return the serialized reference of the user
     */
    public String getUserName()
    {
        return this.userName;
    }

    /**
     * @param userName the serialized reference of the user
     */
    public void setUserName(String userName)
    {
        this.userName = userName;
    }

    /**
     * @return the full name of the visited page (e.g. {@code Main.WebHome})
     */
    public String getDocumentName()
    {
        return this.documentName;
    }

    /**
     * @param documentName the full name of the visited page
     */
    public void setDocumentName(String documentName)
    {
        this.documentName = documentName;
    }

    /**
     * @return the title of the page at the time it was visited, so that the entry stays readable once the page is
     *         renamed or deleted
     */
    public String getTitle()
    {
        return this.title;
    }

    /**
     * @param title the title of the page at the time it was visited
     */
    public void setTitle(String title)
    {
        this.title = title;
    }

    /**
     * @return the date of the last visit of that page
     */
    public Date getDate()
    {
        return this.date;
    }

    /**
     * @param date the date of the last visit of that page
     */
    public void setDate(Date date)
    {
        this.date = date;
    }
}
