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
package org.xwiki.shortlink.internal;

import java.util.Arrays;
import java.util.Date;
import java.util.List;

import javax.inject.Inject;
import javax.inject.Named;
import javax.inject.Singleton;

import org.apache.commons.lang3.StringUtils;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.xwiki.bridge.event.DocumentCreatingEvent;
import org.xwiki.bridge.event.DocumentUpdatingEvent;
import org.xwiki.component.annotation.Component;
import org.xwiki.observation.EventListener;
import org.xwiki.observation.event.Event;
import org.xwiki.shortlink.ShortLinkManager;

import com.xpn.xwiki.XWikiContext;
import com.xpn.xwiki.doc.XWikiDocument;
import com.xpn.xwiki.objects.BaseObject;

/**
 * Assigns a short code when a page is created, and repairs missing or duplicated codes when a page is saved.
 * <p>
 * The listener modifies the document that is being saved (the event source), so no extra revision is created. Failures
 * are only logged: the short link feature must never break a page save.
 *
 * @version $Id$
 * @since 18.1.0
 */
@Component
@Named("shortlink")
@Singleton
public class ShortLinkDocumentListener implements EventListener
{
    private static final Logger LOGGER = LoggerFactory.getLogger(ShortLinkDocumentListener.class);

    private static final String NAME = "shortlink";

    @Inject
    private ShortLinkManager shortLinkManager;

    @Override
    public String getName()
    {
        return NAME;
    }

    @Override
    public List<Event> getEvents()
    {
        return Arrays.asList(new DocumentCreatingEvent(), new DocumentUpdatingEvent());
    }

    @Override
    public void onEvent(Event event, Object source, Object data)
    {
        if (!(source instanceof XWikiDocument) || !(data instanceof XWikiContext)) {
            return;
        }
        XWikiDocument document = (XWikiDocument) source;
        XWikiContext context = (XWikiContext) data;
        try {
            BaseObject object = document.getXObject(ShortLinkCodeClassInitializer.REFERENCE);
            String code = object == null
                ? null : object.getStringValue(ShortLinkCodeClassInitializer.PROPERTY_CODE);
            if (StringUtils.isNotBlank(code)
                && !this.shortLinkManager.isCodeUsedByOtherDocument(code.trim(), document.getDocumentReferenceWithLocale())) {
                return;
            }

            String newCode = this.shortLinkManager.createUniqueCode();
            if (object == null) {
                object = document.getXObject(ShortLinkCodeClassInitializer.REFERENCE, true, context);
            }
            object.setStringValue(ShortLinkCodeClassInitializer.PROPERTY_CODE, newCode);
            object.setDateValue(ShortLinkCodeClassInitializer.PROPERTY_CREATED, new Date());
        } catch (Exception e) {
            LOGGER.warn("为页面 [{}] 分配短链编号失败", document.getDocumentReference(), e);
        }
    }
}
