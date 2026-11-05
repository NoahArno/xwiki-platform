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
package org.xwiki.shortlink;

import org.xwiki.model.reference.DocumentReference;

import com.xpn.xwiki.doc.XWikiDocument;

/**
 * Stores and resolves the stable short code of a page.
 * <p>
 * The code is stored as an XObject on the page so that it follows the page on rename/move, copy, delete and restore.
 *
 * @version $Id$
 * @since 18.1.0
 */
public interface ShortLinkManager
{
    /**
     * @param documentReference the page
     * @return the short code of the page, or {@code null} if the page has none yet
     * @throws ShortLinkException if the code cannot be read
     */
    String getCode(DocumentReference documentReference) throws ShortLinkException;

    /**
     * Returns the short code of the page, allocating a new one if the page has none yet.
     *
     * @param documentReference the page
     * @return the short code
     * @throws ShortLinkException if the code cannot be allocated
     */
    String getOrCreateCode(DocumentReference documentReference) throws ShortLinkException;

    /**
     * Same as {@link #getOrCreateCode(DocumentReference)} but reuses an already loaded document, which avoids loading
     * the same document twice in the same request (and the Hibernate "different object with the same identifier"
     * error that can follow).
     *
     * @param document the page, already loaded
     * @return the short code
     * @throws ShortLinkException if the code cannot be allocated
     */
    String getOrCreateCode(XWikiDocument document) throws ShortLinkException;

    /**
     * Resolves a short code to the page it points to.
     *
     * @param code the short code
     * @return the page, or {@code null} if the code is unknown
     * @throws ShortLinkException if the resolution fails
     */
    DocumentReference resolve(String code) throws ShortLinkException;

    /**
     * @param code the short code
     * @param documentReference the page to exclude from the check
     * @return {@code true} if another page already uses this code
     * @throws ShortLinkException if the check fails
     */
    boolean isCodeUsedByOtherDocument(String code, DocumentReference documentReference) throws ShortLinkException;

    /**
     * Creates a code which is not used by any page yet.
     *
     * @return a unique short code
     * @throws ShortLinkException if no unique code could be generated
     */
    String createUniqueCode() throws ShortLinkException;
}
