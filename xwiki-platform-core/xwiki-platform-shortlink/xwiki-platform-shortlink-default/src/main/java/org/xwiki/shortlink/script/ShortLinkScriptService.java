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
package org.xwiki.shortlink.script;

import javax.inject.Inject;
import javax.inject.Named;
import javax.inject.Singleton;

import org.slf4j.Logger;
import org.xwiki.component.annotation.Component;
import org.xwiki.model.reference.DocumentReference;
import org.xwiki.script.service.ScriptService;
import org.xwiki.shortlink.ShortLinkException;
import org.xwiki.shortlink.ShortLinkManager;

import com.xpn.xwiki.api.Document;

/**
 * Script service exposing short links to Velocity and Groovy, mainly for the backfill script.
 *
 * @version $Id$
 * @since 18.1.0
 */
@Component
@Named("shortlink")
@Singleton
public class ShortLinkScriptService implements ScriptService
{
    @Inject
    private Logger logger;

    @Inject
    private ShortLinkManager shortLinkManager;

    /**
     * @param documentReference the page
     * @return the short code of the page, or {@code null} if it has none
     */
    public String getCode(DocumentReference documentReference)
    {
        try {
            return this.shortLinkManager.getCode(documentReference);
        } catch (ShortLinkException e) {
            this.logger.warn("读取页面 [{}] 的短链编号失败", documentReference, e);
            return null;
        }
    }

    /**
     * @param documentReference the page
     * @return the short code of the page, allocating one if needed, or {@code null} on failure
     */
    public String getOrCreateCode(DocumentReference documentReference)
    {
        try {
            return this.shortLinkManager.getOrCreateCode(documentReference);
        } catch (ShortLinkException e) {
            this.logger.warn("为页面 [{}] 分配短链编号失败", documentReference, e);
            return null;
        }
    }

    /**
     * Allocates a code for an already loaded document (avoids loading it twice in the same request).
     *
     * @param document the page, as exposed by the scripting API
     * @return the short code of the page, allocating one if needed, or {@code null} on failure
     */
    public String getOrCreateCode(Document document)
    {
        if (document == null) {
            return null;
        }
        try {
            return this.shortLinkManager.getOrCreateCode(document.getDocument());
        } catch (ShortLinkException e) {
            this.logger.warn("为页面 [{}] 分配短链编号失败", document.getDocumentReference(), e);
            return null;
        }
    }

    /**
     * @param code the short code
     * @return the page the code points to, or {@code null}
     */
    public DocumentReference resolve(String code)
    {
        try {
            return this.shortLinkManager.resolve(code);
        } catch (ShortLinkException e) {
            this.logger.warn("解析短链编号 [{}] 失败", code, e);
            return null;
        }
    }
}
