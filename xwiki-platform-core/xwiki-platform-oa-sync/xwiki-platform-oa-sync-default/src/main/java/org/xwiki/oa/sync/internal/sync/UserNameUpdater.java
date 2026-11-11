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
package org.xwiki.oa.sync.internal.sync;

import org.apache.commons.lang3.StringUtils;
import org.xwiki.model.reference.DocumentReference;

import com.xpn.xwiki.XWiki;
import com.xpn.xwiki.XWikiContext;
import com.xpn.xwiki.XWikiException;
import com.xpn.xwiki.doc.XWikiDocument;
import com.xpn.xwiki.objects.BaseObject;

/**
 * Writes the OA display name into the XWiki user profile.
 * <p>
 * The name is stored in {@code XWiki.XWikiUsers.first_name} and {@code last_name} is cleared, because XWiki builds
 * the display name as {@code first_name + ' ' + last_name}: keeping a stale last name would produce
 * "张三 旧姓". Blank names are ignored so that a source without a name column (or with a temporarily empty one)
 * never wipes a name that is already set.
 * <p>
 * The update is idempotent: when the profile already holds {@code (fullName, "")} nothing is saved, so a nightly
 * full sync doesn't bump document versions for unchanged users.
 *
 * @version $Id$
 */
public final class UserNameUpdater
{
    /**
     * The standard XWiki user class, relative to the user's wiki.
     */
    private static final String USERS_CLASS_NAME = "XWikiUsers";

    private static final String USERS_CLASS_SPACE = "XWiki";

    private static final String FIRST_NAME_PROPERTY = "first_name";

    private static final String LAST_NAME_PROPERTY = "last_name";

    /**
     * {@code XWU_FIRST_NAME} is a 255 chars column; truncate instead of failing the whole user sync.
     */
    private static final int MAX_NAME_LENGTH = 255;

    private UserNameUpdater()
    {
        // Utility class.
    }

    /**
     * Set the user display name, overwriting an existing one, only when it actually differs.
     *
     * @param userReference the user profile reference
     * @param fullName the name from the OA source; {@code null} or blank means "leave the profile untouched"
     * @param context the XWiki context
     * @return {@code true} if the user profile was saved, {@code false} if nothing had to change
     * @throws XWikiException if the user profile cannot be read or saved
     */
    public static boolean updateIfNeeded(DocumentReference userReference, String fullName, XWikiContext context)
        throws XWikiException
    {
        String name = StringUtils.trimToEmpty(fullName);
        if (name.isEmpty()) {
            return false;
        }
        if (name.length() > MAX_NAME_LENGTH) {
            name = name.substring(0, MAX_NAME_LENGTH);
        }

        XWiki wiki = context.getWiki();
        DocumentReference usersClassReference =
            new DocumentReference(userReference.getWikiReference().getName(), USERS_CLASS_SPACE, USERS_CLASS_NAME);
        XWikiDocument userDoc = wiki.getDocument(userReference, context);
        BaseObject userObject = userDoc.getXObject(usersClassReference);
        if (userObject == null) {
            // Not a user profile (shouldn't happen for a reference built by the sync), don't create anything.
            return false;
        }

        boolean unchanged = name.equals(userObject.getStringValue(FIRST_NAME_PROPERTY))
            && StringUtils.isEmpty(userObject.getStringValue(LAST_NAME_PROPERTY));
        if (unchanged) {
            return false;
        }

        // Never mutate the cached document in place: clone first, like the group updates do.
        XWikiDocument modified = userDoc.clone();
        BaseObject modifiedObject = modified.getXObject(usersClassReference);
        modifiedObject.setStringValue(FIRST_NAME_PROPERTY, name);
        modifiedObject.setStringValue(LAST_NAME_PROPERTY, "");
        wiki.saveDocument(modified, "OA sync: 更新用户姓名 " + userReference.getName(), context);
        return true;
    }
}
