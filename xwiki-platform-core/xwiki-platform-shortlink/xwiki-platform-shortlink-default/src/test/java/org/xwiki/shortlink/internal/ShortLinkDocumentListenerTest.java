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

import java.util.Date;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.MockitoAnnotations;
import org.xwiki.bridge.event.DocumentCreatingEvent;
import org.xwiki.bridge.event.DocumentUpdatingEvent;
import org.xwiki.model.reference.DocumentReference;
import org.xwiki.shortlink.ShortLinkManager;

import com.xpn.xwiki.XWikiContext;
import com.xpn.xwiki.doc.XWikiDocument;
import com.xpn.xwiki.objects.BaseObject;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * Unit tests for {@link ShortLinkDocumentListener}.
 *
 * @version $Id$
 */
class ShortLinkDocumentListenerTest
{
    private static final DocumentReference DOCUMENT_REFERENCE = new DocumentReference("xwiki", "Space", "Page");

    @Mock
    private ShortLinkManager shortLinkManager;

    @Mock
    private XWikiDocument document;

    @Mock
    private XWikiContext context;

    @Mock
    private BaseObject object;

    @InjectMocks
    private ShortLinkDocumentListener listener;

    @BeforeEach
    void setUp()
    {
        MockitoAnnotations.openMocks(this);
    }

    @Test
    void assignsCodeWhenDocumentIsCreated() throws Exception
    {
        when(this.document.getDocumentReferenceWithLocale()).thenReturn(DOCUMENT_REFERENCE);
        when(this.document.getXObject(ShortLinkCodeClassInitializer.REFERENCE)).thenReturn(null);
        when(this.document.getXObject(ShortLinkCodeClassInitializer.REFERENCE, true, this.context)).thenReturn(
            this.object);
        when(this.shortLinkManager.createUniqueCode()).thenReturn("AbCdEf23");

        this.listener.onEvent(new DocumentCreatingEvent(), this.document, this.context);

        verify(this.object).setStringValue(ShortLinkCodeClassInitializer.PROPERTY_CODE, "AbCdEf23");
        verify(this.object).setDateValue(eq(ShortLinkCodeClassInitializer.PROPERTY_CREATED), any(Date.class));
    }

    @Test
    void keepsExistingUniqueCode() throws Exception
    {
        when(this.document.getDocumentReferenceWithLocale()).thenReturn(DOCUMENT_REFERENCE);
        when(this.document.getXObject(ShortLinkCodeClassInitializer.REFERENCE)).thenReturn(this.object);
        when(this.object.getStringValue(ShortLinkCodeClassInitializer.PROPERTY_CODE)).thenReturn("AbCdEf23");
        when(this.shortLinkManager.isCodeUsedByOtherDocument("AbCdEf23", DOCUMENT_REFERENCE)).thenReturn(false);

        this.listener.onEvent(new DocumentUpdatingEvent(), this.document, this.context);

        verify(this.shortLinkManager, never()).createUniqueCode();
        verify(this.object, never()).setStringValue(anyString(), anyString());
    }

    @Test
    void reassignsCodeUsedByAnotherDocument() throws Exception
    {
        when(this.document.getDocumentReferenceWithLocale()).thenReturn(DOCUMENT_REFERENCE);
        when(this.document.getXObject(ShortLinkCodeClassInitializer.REFERENCE)).thenReturn(this.object);
        when(this.object.getStringValue(ShortLinkCodeClassInitializer.PROPERTY_CODE)).thenReturn("AbCdEf23");
        when(this.shortLinkManager.isCodeUsedByOtherDocument("AbCdEf23", DOCUMENT_REFERENCE)).thenReturn(true);
        when(this.shortLinkManager.createUniqueCode()).thenReturn("ZzZzZz23");

        this.listener.onEvent(new DocumentCreatingEvent(), this.document, this.context);

        verify(this.object).setStringValue(ShortLinkCodeClassInitializer.PROPERTY_CODE, "ZzZzZz23");
    }

    @Test
    void ignoresUnsupportedSource() throws Exception
    {
        this.listener.onEvent(new DocumentCreatingEvent(), new Object(), this.context);

        verifyNoInteractions(this.shortLinkManager);
        verifyNoInteractions(this.document);
    }
}
